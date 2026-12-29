import type { Reference } from "@earendil-works/pi-roam/v1";
import {
	allow,
	type Context,
	type Ctx,
	constant,
	defineFacet,
	deny,
	invalid,
	type KindName,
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
} from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Desk, type Hit, Library, memory, messages, names, Page, Pages, Tools } from "./contract.ts";
import { changeId, MemoryDesk } from "./desk.ts";
import { type ChangeView, type NoteView, type Outcome, OwnMemory, type QuestionView } from "./own.ts";
import { botScope, isBot } from "./scope.ts";
import { Conflict, type Store } from "./store.ts";
import { documents, withVault } from "./vault.ts";

type Root = Ctx<PiRoamPrincipal>;
// Optional kavii.bots workspace token. No import or installation requirement.
const Bot = { name: "kavii.bots.bot" as KindName };
function placeOf({ row, kind, name }: { row: string; kind: string; name: string }) {
	return kind === Bot.name
		? { id: botScope(row), name: `Bot · ${name} · ${row.slice(-8)}` }
		: { id: String(row), name };
}
const Projects = memory.selection("projects", { kinds: [Project, Bot], depth: "below", sort: [] });
const switches = memory.thingValue(Tools, "switches", switchesValue(names));
async function projects(root: Root) {
	const all = await root.get(SelectionList, { workspace: PI_WORKSPACE, selection: Projects.name, screen: uuidv7() });
	const watch = await all.list.watch(root);
	watch.start(async () => {});
	try {
		while (watch.value.moreAfter) await all.more(root);
		return watch.value.rows.map(placeOf);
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
	let project = "";
	while (workspace && workspace !== PI_WORKSPACE) {
		const place: Reference<typeof Workspace> = await root.get(Workspace, { workspace });
		const info = await until(place.info, () => true, root);
		if (info.kind === Bot.name) return botScope(workspace);
		if (info.kind === Project.name && !project) project = String(workspace);
		workspace = info.parent;
	}
	return project;
}
const listeners = new Map<string, () => void>();
function use<T>(dir: string, person: PersonId, fn: (store: Store) => T) {
	try {
		const result = withVault(dir, person, (s) => {
			try {
				return fn(s);
			} catch (error) {
				if (error instanceof Conflict) return error;
				throw error;
			}
		});
		if (result instanceof Conflict) throw result;
		return result;
	} catch (error) {
		const text = error instanceof Error ? error.message : "Memory unavailable";
		throw invalid("args", text, { message: messages.message("problem", text) });
	}
}
export default defineFacet((host) => {
	serveSelections(host, [Projects, Pages]);
	host.serve(
		OwnMemory,
		(_, principal, _admitted, self) => {
			if (principal.kind !== "person") throw Error("Owner required");
			const runtime = self.registry(ServerRuntime);
			const notes = self.writable<NoteView[]>([]),
				changes = self.writable<ChangeView[]>([]),
				questions = self.writable<QuestionView[]>([]),
				problem = self.writable("");
			let places: { id: string; name: string }[] = [];
			const desk = <T>(act: (d: MemoryDesk) => T) =>
				use(runtime.value.dataDir, principal.person, (s) => act(new MemoryDesk(s, places)));
			const refresh = () => {
				try {
					const d = desk((x) => x);
					notes.set(d.notes);
					changes.set(d.changes);
					questions.set(d.questions);
					problem.set("");
				} catch {
					problem.set("Cannot read local memory. Check the private directory and backup.");
				}
			};
			const selection = self.get(SelectionList, {
				workspace: PI_WORKSPACE,
				selection: Projects.name,
				screen: uuidv7(),
			});
			self.on(selection.list, async ({ value }, ctx) => {
				places = value.rows.map(placeOf);
				refresh();
				if (value.moreAfter) await selection.more(ctx);
			});
			self.open(
				async (ctx) => {
					places = await runtime.value.host.root(projects, ctx);
					refresh();
					const notify = () => refresh();
					listeners.set(principal.person, notify);
					return notify;
				},
				(notify) => {
					if (listeners.get(principal.person) === notify) listeners.delete(principal.person);
				},
			);
			const press = async (fn: (d: MemoryDesk) => Hit): Promise<Outcome> => {
				try {
					const hit = desk(fn);
					refresh();
					return { kind: "done", why: "", change: changeId(hit) };
				} catch (error) {
					refresh();
					return { kind: "failed", why: error instanceof Error ? error.message : "Cannot save", change: "" };
				}
			};
			return {
				notes: self.derive([notes], ([n]) => n),
				questions: self.derive([questions], ([q]) => q),
				changes: self.derive([changes], ([c]) => c),
				problem: self.derive([problem], ([p]) => p),
				waiting: self.derive([questions], ([q]) => q.length),
				pin: ({ key }) => press((d) => d.edit(key, "pin")),
				confirm: ({ key }) => press((d) => d.edit(key, "confirm")),
				change: ({ key, to, details }) => press((d) => d.edit(key, "change", to, details)),
				forget: ({ key }) => press((d) => d.edit(key, "forget")),
				undo: ({ change }) => press((d) => d.edit(change, "undo")),
				settle: ({ question, pick, text }) => press((d) => d.settle(question, pick, text)),
				add: ({ file, head, text }) =>
					press((d) =>
						d.store.learn(
							d.project(file),
							{
								scope: file === "About me.md" ? "global" : "project",
								summary: text,
								details: "",
								pinned: head === "## Always",
							},
							"owner",
						),
					),
				tryOut: async ({ text, note }) =>
					desk((d) => {
						const scope = d.notes.find((n) => n.title === note);
						const ids = d.store.pick(scope ? d.project(scope.file) : "", text);
						return {
							why: "",
							lines: d.notes.flatMap((n) =>
								n.lines
									.filter((l) => ids.includes(d.get(l.key!).id))
									.map((l) => ({ file: n.file, key: l.key!, head: l.head, text: l.text })),
							),
						};
					}),
			};
		},
		{ admit: admitOwner },
	);

	thingServer(host, Page, { implement: () => ({}) });
	serveToolSwitches(host, Tools, names, switches);
	host.serve(
		Library,
		(_params, principal, _admitted, self) => {
			if (principal.kind !== "person") throw Error("Owner sign-in required.");
			const runtime = self.registry(ServerRuntime);
			const run = async <T>(fn: (s: Store) => T) => use(runtime.value.dataDir, principal.person, fn);
			const mutate = async (fn: (s: Store) => null) => {
				const result = await run(fn);
				listeners.get(principal.person)?.();
				return result;
			};
			return {
				projects: async (_, ctx) => {
					const places = await runtime.value.host.root(projects, ctx);
					// Memories outlive a removed project. Keep them available to the owner for review or deletion.
					const known = new Set(places.map((p) => p.id));
					for (const id of await run((s) => s.projectIds()))
						if (!known.has(id))
							places.push({
								id,
								name: `Unavailable ${isBot(id) ? "bot" : "project"} · ${id.slice(-8)}`,
							});
					return places;
				},
				list: ({ project, query, offset }) => run((s) => s.list(project, query, offset, 30, false, true)),
				history: ({ id }) => run((s) => s.history(id)),
				save: (args) =>
					mutate((s) => {
						s.save(args);
						return null;
					}),
				restore: ({ id, revision }) =>
					mutate((s) => {
						s.restore(id, revision);
						return null;
					}),
				remove: ({ id, revision, includePending }) =>
					mutate((s) => {
						s.remove(id, revision, includePending);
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
			const run = <T>(
				ctx: Context,
				fn: (s: Store, project: string, person: PersonId) => T,
				write?: "global" | "project",
			) =>
				runtime.value.host.root(async (root) => {
					const project = await scope(session, root);
					const person = await audience(session, root);
					if (write === "global" && isBot(project))
						throw invalid("args", "Global memory is read-only in bots. Use project for this bot.");
					try {
						return use(runtime.value.dataDir, person, (s) => fn(s, project, person));
					} finally {
						if (write) listeners.get(person)?.();
					}
				}, ctx);
			return {
				prompt: ({ query }, ctx) => run(ctx, (s, p) => s.prompt(p, query)),
				search: ({ query }, ctx) =>
					run(ctx, (s, p, person) =>
						query.startsWith("doc:")
							? { matches: [], passages: documents(runtime.value.dataDir, person, query.slice(4)) }
							: { matches: s.list(p, query, 0, 10, true) },
					),
				read: ({ id }, ctx) => run(ctx, (s, p) => s.access(p, id)),
				history: ({ id, limit }, ctx) => run(ctx, (s, p) => ({ versions: s.agentHistory(p, id, limit) })),
				update: (args, ctx) => run(ctx, (s, p) => s.revise(p, args, session), args.scope),
				forget: (args, ctx) => run(ctx, (s, p) => s.revise(p, args, session), args.scope),
				remember: (args, ctx) =>
					run(
						ctx,
						(s, p) => {
							if (args.scope === "project" && !p) throw Error("No current project.");
							return s.learn(args.scope === "global" ? "" : p, args, session);
						},
						args.scope,
					),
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
