// Makes the worktree of a chat started with the option on, with the outside worktree plugin's own code for it.
import {
	allow,
	constant,
	defineFacet,
	deny,
	idOf,
	type PersonId,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo, makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { nameOf } from "../../lib/option.ts";
import type { Root } from "../../lib/option-server.ts";
import { markCommand } from "../../lib/worktree-mark.ts";
import { Checkout } from "../../vendor/worktree/src/git.ts";
import { branches, slug } from "./branches.ts";
import { serveCleanup } from "./cleanup.ts";
import { CodingChat, HelperTree, InWorktree, WithWorktree } from "./contract.ts";

/** Both the composer and native helpers use the same checkout and cleanup convention. */
async function ownWorktree(
	session: SessionId,
	text: string,
	keep: MachineKeep,
	root: Root,
	mode: "agent" | { helper: string } | { from: string; suggestion: string },
): Promise<string | null> {
	const list = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list.list, (now) => now.rows.length > 0, root)).rows;
	const agent = await root.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const configure = withTicks(agent, "configure");
	const main = await until(agent.main, (key) => key !== null, root);
	const at = await until(agent.location, () => true, root);
	if (!at) return null;
	if (configure === undefined || main === null) throw new Error("It works in no folder.");
	const machine = await reachMachine(await root.get(Things, {}), keep, session, at.machine, root);
	if (!machine) throw new Error("Cannot reach the session machine.");
	const checkout = await Checkout.at(machine.env, at.folder, root);
	if (!checkout) return null;
	const helper = typeof mode === "object" && "helper" in mode ? mode.helper : undefined;
	const choice = typeof mode === "object" && "from" in mode ? mode : undefined;
	let from = "HEAD";
	if (choice) {
		const available = await branches(machine.env, checkout.top, root);
		from = choice.from || available[0]!;
		if (!available.includes(from)) throw new Error(`The selected branch is no longer available: ${from}`);
	}
	const words = slug(choice?.suggestion ?? "") || slug(nameOf(text)) || "chat";
	const { folder } = await checkout.add(`chat/${words}-${helper ?? session.slice(-12)}`, from);
	// Made by us: the cleanup page lists it. One without this note is left alone for ever, so a failure here is no harm.
	await machine.env.exec(markCommand(nameOf(text) || "Chat"), { cwd: folder }, root);
	if (helper) return folder;
	await configure.moveLocation(
		{ conversation: main, location: { machine: at.machine, folder: folder as never } },
		root,
	);
	return folder;
}

/** What went wrong, in words: a refusal of the outside plugin carries git's own among its message's values. */
function whyOf(error: unknown): string {
	const { message, details } = error as { message?: string; details?: { message?: { params?: readonly unknown[] } } };
	return [message ?? String(error), ...(details?.message?.params ?? []).map(String)].join("\n").slice(0, 8_000);
}

export default defineFacet((host) => {
	serveCleanup(host);
	const started = new Set<SessionId>();
	host.serve(CodingChat, (_, self) => {
		const keep = self.registry(MachineConnections);
		return {
			spawn: async ({ project, name, person, shared }, root) => {
				const { workspace } = await makeWorkspace(
					await root.get(Things, {}),
					SessionWorkspace,
					{ workspace: project, name, input: { nameFromFirstMessage: false }, by: { kind: "person", person } },
					root,
				);
				const session = sessionOf(workspace);
				started.add(session); // This spawn already chose its own checkout, including explicit sharing.
				if (!shared) await ownWorktree(session, name, keep.value, root, "agent");
				return session;
			},
		};
	});
	host.serve(
		HelperTree,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime),
				keep = self.registry(MachineConnections);
			return {
				make: ({ name, key }, ctx) =>
					runtime.value.host.root((root) => ownWorktree(session, name, keep.value, root, { helper: key }), ctx),
			};
		},
		{
			admit: ({ session }, p) =>
				constant(p.kind === "worker" && p.session === session ? allow({}) : deny("Only the spawning session")),
		},
	);

	// A composer reports changes while mounted. Like the other start options, resolve
	// at creation time, not at first generation (the composer has usually closed by then).
	type Choice = { at: number; on: boolean; from?: string };
	const choices = new Map<string, Choice[]>();
	host.serve(
		InWorktree,
		({ place }, principal, { person }, self) => {
			const keep = self.registry(MachineConnections),
				runtime = self.registry(ServerRuntime);
			const caller = callerOfPrincipal(principal);
			return {
				choose: async ({ on, from }) => {
					const key = `${person}:${place}`;
					choices.set(
						key,
						[{ at: Date.now(), on, ...(from === undefined ? {} : { from }) }, ...(choices.get(key) ?? [])].slice(
							0,
							20,
						),
					);
					return null;
				},
				branches: (_, ctx) =>
					runtime.value.host.root(async (root) => {
						const { location } = await nearestDefaults(place, root);
						if (location?.kind !== "folder") return [];
						const { machine, folder } = location.location;
						const things = await root.get(Things, {});
						if ((await placeReachNow(things, { workspace: place, machine }, caller, root)).kind !== "use")
							throw new Error("Machine access required.");
						const at = await reachMachine(things, keep.value, place, machine, root);
						if (!at) throw new Error("Cannot reach the project machine.");
						if (!(await Checkout.at(at.env, folder, root))) return [];
						return branches(at.env, folder, root);
					}, ctx),
			};
		},
		{
			admit: ({ place }, principal, self) => {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") return constant(deny("People only"));
				return self.derive([givesTo(self, place, caller)], ([given]) =>
					Object.hasOwn(given, place) ? allow({ person: caller.person }) : deny("Not present here"),
				);
			},
		},
	);
	host.serve(
		WithWorktree,
		({ session }, _, _admitted, self) => {
			const runtime = self.registry(ServerRuntime),
				keep = self.registry(MachineConnections);
			const choice = async (person: PersonId, root: Root) => {
				if (started.has(session)) return undefined;
				const own = await root.get(Workspace, { workspace: session });
				const { parent } = await until(own.info, () => true, root);
				const made = Number.parseInt(session.replaceAll("-", "").slice(0, 12), 16);
				const picked = choices.get(`${person}:${parent}`)?.find((c) => c.at <= made);
				return picked?.on && made - picked.at < 3600000 ? picked : undefined;
			};
			return {
				plan: ({ person }, ctx) =>
					runtime.value.host.root(async (root) => (await choice(person, root))?.from !== undefined, ctx),
				begin: ({ person, text, suggestion }, ctx) =>
					runtime.value.host.root(async (root) => {
						const picked = await choice(person, root);
						if (!picked || started.has(session)) return { kind: "go" as const };
						started.add(session);
						try {
							const folder = await ownWorktree(session, text, keep.value, root, {
								from: picked.from ?? "",
								suggestion: suggestion ?? "",
							});
							if (!folder) return { kind: "go" as const };
							return {
								kind: "note" as const,
								note: `This session has a git worktree and a branch of its own now: tools run in ${folder}, not in the folder named before.`,
							};
						} catch (error) {
							return {
								kind: "note" as const,
								note: `This session was to get a git worktree of its own, but making it failed:\n\n${whyOf(error)}\n\nTell the person exactly that, and do nothing else: you are in the project's own folder.`,
							};
						}
					}, ctx),
			};
		},
		{
			admit: ({ session }, p) =>
				constant(
					p.kind === "server" || (p.kind === "worker" && p.session === session)
						? allow({})
						: deny("Its own worker only"),
				),
		},
	);
});
