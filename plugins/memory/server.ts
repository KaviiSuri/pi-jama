import { join } from "node:path";
import type { Reference } from "@earendil-works/pi-roam/v1";
import {
	allow,
	type Context,
	type Ctx,
	constant,
	defineFacet,
	deny,
	invalid,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SelectionList,
	type SessionId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	admitOwner,
	callerKey,
	OneThing,
	RolePersons,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Desk, Library, memory, messages, names, Page, Tools } from "./contract.ts";
import { Store } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;
const Projects = memory.selection("projects", { kinds: [Project], depth: "below", sort: [] });
const switches = memory.thingValue(Tools, "switches", switchesValue(names));
async function projects(root: Root) {
	const all = await root.get(SelectionList, { workspace: PI_WORKSPACE, selection: Projects.name, screen: uuidv7() });
	const watch = await all.list.watch(root);
	watch.start(async () => {});
	try {
		while (watch.value.moreAfter) await all.more(root);
		return watch.value.rows.map(({ row, name }) => ({ id: String(row), name }));
	} finally {
		await watch.stop();
	}
}
// RolePersons includes direct grants on things (e.g. the agent) and owners, but not
// inherited workspace access. Check the effective workspace answer for those too.
async function audience(session: SessionId, root: Root) {
	const things = await root.get(Things, {});
	const direct = await until((await root.get(RolePersons, { workspace: session })).persons, () => true, root);
	const [person] = direct;
	if (!person || direct.length !== 1) throw Error("Memory requires a private session.");
	const everyone = await until((await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons, () => true, root);
	if (!everyone.includes(person)) throw Error("Cannot determine session audience.");
	for (const id of everyone) {
		const access = await things.answerOf(
			{ workspace: session, thing: session, callerKey: callerKey({ kind: "person", person: id, name: "" }) },
			root,
		);
		if (Boolean(access) !== (id === person)) throw Error("Memory requires a private session.");
	}
	return person;
}
async function scope(session: SessionId, root: Root) {
	const device = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
	const agents = { kind: "agent", session } as const;
	if (
		!device ||
		!machineAvailable(agents, await machineAnswer(await root.get(Things, {}), session, device, agents, root))
	)
		throw Error("Memory requires Work on This device.");
	let workspace: WorkspaceId | null = session;
	while (workspace && workspace !== PI_WORKSPACE) {
		if ((await root.get(WorkspaceKindOf, { workspace })).kind.value === Project.name) return String(workspace);
		const place: Reference<typeof Workspace> = await root.get(Workspace, { workspace });
		workspace = (await until(place.info, () => true, root)).parent;
	}
	return "";
}
function use<T>(dir: string, person: PersonId, fn: (store: Store) => T) {
	const store = new Store(join(dir, `kavii-memory-${Buffer.from(person).toString("hex")}.sqlite`));
	try {
		return fn(store);
	} catch (error) {
		const text = error instanceof Error ? error.message : "Memory unavailable";
		throw invalid("args", text, { message: messages.message("problem", text) });
	} finally {
		store.db.close();
	}
}
export default defineFacet((host) => {
	serveSelections(host, [Projects]);
	thingServer(host, Page, { implement: () => ({}) });
	serveToolSwitches(host, Tools, names, switches);
	host.serve(
		Library,
		(_params, principal, _admitted, self) => {
			if (principal.kind !== "person") throw Error("Owner sign-in required.");
			const runtime = self.registry(ServerRuntime);
			const run = async <T>(fn: (s: Store) => T) => use(runtime.value.dataDir, principal.person, fn);
			return {
				projects: async (_, ctx) => {
					const places = await runtime.value.host.root(projects, ctx);
					// Memories outlive a removed project. Keep them available to the owner for review or deletion.
					const known = new Set(places.map((p) => p.id));
					for (const id of await run((s) => s.projectIds()))
						if (!known.has(id)) places.push({ id, name: `Unavailable project · ${id.slice(-8)}` });
					return places;
				},
				list: ({ project, query, offset }) => run((s) => s.list(project, query, offset, 30, false, true)),
				history: ({ id }) => run((s) => s.history(id)),
				save: (args) =>
					run((s) => {
						s.save(args);
						return null;
					}),
				restore: ({ id, revision }) =>
					run((s) => {
						s.restore(id, revision);
						return null;
					}),
				remove: ({ id, revision }) =>
					run((s) => {
						s.remove(id, revision);
						return null;
					}),
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		Desk,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const run = <T>(ctx: Context, fn: (s: Store, project: string) => T) =>
				runtime.value.host.root(async (root) => {
					const project = await scope(session, root);
					const person = await audience(session, root);
					return use(runtime.value.dataDir, person, (s) => fn(s, project));
				}, ctx);
			return {
				prompt: (_, ctx) => run(ctx, (s, p) => s.prompt(p)),
				search: ({ query }, ctx) => run(ctx, (s, p) => ({ matches: s.list(p, query, 0, 10, true) })),
				read: ({ id }, ctx) => run(ctx, (s, p) => s.access(p, id)),
				history: ({ id, limit }, ctx) => run(ctx, (s, p) => ({ versions: s.agentHistory(p, id, limit) })),
				update: (args, ctx) => run(ctx, (s, p) => s.revise(p, args, session)),
				forget: (args, ctx) => run(ctx, (s, p) => s.revise(p, args, session)),
				remember: (args, ctx) =>
					run(ctx, (s, p) => {
						if (args.scope === "project" && !p) throw Error("No current project.");
						return s.learn(args.scope === "global" ? "" : p, args, session);
					}),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session ? allow({}) : deny("Session agents only"),
				),
		},
	);
});
