// Makes the worktree of a chat started with the option on, with the outside worktree plugin's own code for it.
import {
	allow,
	constant,
	defineFacet,
	deny,
	idOf,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { nameOf } from "../../lib/option.ts";
import { type Root, serveStartOption } from "../../lib/option-server.ts";
import { markCommand } from "../../lib/worktree-mark.ts";
import { Checkout } from "../../vendor/worktree/src/git.ts";
import { serveCleanup } from "./cleanup.ts";
import { CodingChat, HelperTree, InWorktree, WithWorktree } from "./contract.ts";

/** Both the composer and native helpers use the same checkout and cleanup convention. */
async function ownWorktree(
	session: SessionId,
	text: string,
	keep: MachineKeep,
	root: Root,
	mode: "composer" | "agent" | { helper: string } = "composer",
): Promise<string | null> {
	const list = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list.list, (now) => now.rows.length > 0, root)).rows;
	const agent = await root.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const configure = withTicks(agent, "configure");
	const main = await until(agent.main, (key) => key !== null, root);
	const at = await until(agent.location, () => true, root);
	if (!at && mode !== "composer") return null;
	if (configure === undefined || main === null || at === null) throw new Error("It works in no folder.");
	const machine = await reachMachine(await root.get(Things, {}), keep, session, at.machine, root);
	if (!machine) throw new Error("Cannot reach the session machine.");
	const checkout = await Checkout.at(machine.env, at.folder, root);
	if (!checkout && mode !== "composer") return null;
	if (checkout === undefined) throw new Error("Its folder is in no git repository.");
	const helper = typeof mode === "object" ? mode.helper : undefined;
	const words = nameOf(text)
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 40)
		.replace(/^-|-$/g, "");
	const { folder } = await checkout.add(
		`chat/${words === "" ? "chat" : words}-${helper ?? session.slice(-4)}`,
		"HEAD",
	);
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
	serveStartOption(host, InWorktree, WithWorktree, (self) => {
		const keep = self.registry(MachineConnections);
		return async ({ session, text }, root) => {
			try {
				const folder = await ownWorktree(session, text, keep.value, root);
				return {
					kind: "note",
					note: `This session has a git worktree and a branch of its own now: tools run in ${folder}, not in the folder named before.`,
				};
			} catch (error) {
				return {
					kind: "note",
					note: `This session was to get a git worktree of its own, but making it failed:\n\n${whyOf(error)}\n\nTell the person exactly that, and do nothing else: you are in the project's own folder.`,
				};
			}
		};
	});
});
