// Tasks on the server: a task comes with its board in one commit, and nobody works on it until it is started.

import {
	BACKGROUND_CONTEXT,
	callerKeyOf,
	defineFacet,
	epochNow,
	type FacetHost,
	idOf,
	invalid,
	type PiRoamPrincipal,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, SessionAccess, Things, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { nameOf } from "../../lib/option.ts";
import { admitPresent, type Root, serveStartOption } from "../../lib/option-server.ts";
import { type BoardId, BoardKind, type Config, FIRST_CONFIG } from "../board/contract.ts";
import { CodingChat } from "../worktree/contract.ts";
import { serveBoards } from "./boards.ts";
import { KeepAsTask, SWITCHES, Task, TaskNotes, TaskTools, ToBacklog } from "./contract.ts";
import { serveDelivery } from "./delivery.ts";
import { checklistOwner, untouched } from "./facts.ts";
import { serveProjectLead } from "./lead.ts";
import { tasksPlugin } from "./plugin.ts";
import { serveSessionTasks } from "./session-tasks.ts";
import { NOTHING, serveStore, TaskStore } from "./store.ts";
import { begin, infoOf, open, serveWaiting, setAfter, taskOf, withStart } from "./work.ts";

const Switches = tasksPlugin.thingValue(TaskTools, "switches", {
	...switchesValue(SWITCHES),
	version: 2,
	migrate: (old) => old as string[],
});

/** The board a task came with. */
export async function boardOf(task: WorkspaceId, ctx: Root) {
	const list = await ctx.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
	const [row] = (await until(list.list, () => true, ctx)).rows;
	const thing = row === undefined ? undefined : idOf(BoardKind, row);
	if (thing === undefined) return undefined;
	return { thing: thing as BoardId, ref: await ctx.get(BoardKind.contract, { workspace: task, thing }) };
}

/** The settings of the project's newest task: whoever set up how work lands there did it for the next one too. */
async function usualConfig(project: WorkspaceId, ctx: Root): Promise<Config> {
	const place = await ctx.get(Workspace, { workspace: project });
	const children = await until(place.children, () => true, ctx);
	const tasks = children.rows
		.filter((row) => row.kind === Task.name)
		.map((row) => row.workspace)
		.sort();
	const newest = tasks.at(-1);
	if (newest === undefined) return FIRST_CONFIG;
	const board = await boardOf(newest, ctx);
	const read = board === undefined ? undefined : withTicks(board.ref, "read");
	if (read === undefined) return FIRST_CONFIG;
	const { config } = await until(read.info, () => true, ctx);
	return { ...config, paused: false };
}

function serveTask(host: FacetHost<PiRoamPrincipal>): void {
	workspaceServer(host, Task, {
		making: async ({ workspace, parent, input }, ctx) => {
			await (await ctx.get(TaskStore, {})).put({ task: workspace, input }, ctx);
			return {
				things: [
					{
						kind: BoardKind,
						name: "Board",
						fixed: true,
						input: {
							goal: input.spec ?? "",
							config: await usualConfig(parent, ctx),
						},
					},
				],
			};
		},
		made: async ({ workspace }, ctx) => {
			const board = await boardOf(workspace, ctx);
			const settings = board === undefined ? undefined : withTicks(board.ref, "settings");
			if (settings === undefined) return;
			// The project's folder: only now, as no machine is in reach of a place that isn't there yet.
			const { location } = await nearestDefaults(workspace, ctx);
			if (location?.kind === "folder") await settings.configure({ location: location.location }, ctx);
		},
		workspaceGone: async (workspace, ctx) => {
			await (await ctx.get(TaskStore, {})).gone({ task: workspace }, ctx);
		},
	});
}

/** What a person sees and says of a task beside its board. */
function serveNotes(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		TaskNotes,
		({ task }, principal, _admitted, self) => {
			const store = self.get(TaskStore, {});
			const runtime = self.registry(ServerRuntime);
			const rows = self.liveQuery(store.one.of, { task }, { first: 1 });
			return {
				tracked: self.derive([rows], ([now]) => now.rows[0]?.tracked ?? NOTHING),
				comment: async ({ text }, ctx) => {
					const by = principal.kind === "person" ? principal.name || "You" : "agent";
					await store.track({ task, comment: { by, at: epochNow(), text } }, ctx);
					return null;
				},
				assign: async ({ subtask, existing, shared }, ctx) => {
					const board = await boardOf(task, ctx);
					if (principal.kind !== "person" || !board || !withTicks(board.ref, "manage"))
						throw invalid("args", "Manage access required.");
					const { parent: project } = await infoOf(task, ctx);
					if (!project || (!existing && !withTicks(await ctx.get(Workspace, { workspace: project }), "make")))
						throw invalid("args", "Project unavailable.");
					if (existing) {
						const target = await infoOf(existing, ctx);
						const access = await ctx.get(SessionAccess, { session: existing, callerKey: callerKeyOf(principal) });
						if (
							!target.present ||
							target.kind !== SessionWorkspace.name ||
							target.parent !== project ||
							!(await until(access.answer, () => true, ctx))?.ticks.includes("send")
						)
							throw invalid("args", "Choose a project session you can message.");
					}
					return withStart(task, () =>
						runtime.value.host.root(async (root) => {
							const { now, info, manage } = await open(task, root);
							const card = now.cards.find((c) => c.number === subtask);
							if (
								!card ||
								card.worker !== "agent" ||
								!untouched(card) ||
								checklistOwner(now) ||
								info.config.paused ||
								(await store.tracked({ task }, root)).closed
							)
								throw invalid("args", "Ticket unavailable.");
							const session =
								existing ??
								(await (
									await root.get(CodingChat, {})
								).spawn({ project, person: principal.person, name: card.title, shared: !!shared }, root));
							await manage.checklist(
								{ session, card: card.id, version: 0, action: { kind: "claim", assignee: session } },
								root,
							);
							// Only the explicit Start gesture authorizes work. Assignment itself is a notification.
							if (!existing)
								await (await root.get(SessionControl, { session })).send(
									{
										text: `Work on task ${task}, ticket #${subtask}. Read it with kavii__tasks__tools__read({task:"${task}",subtask:${subtask}}). Check dependencies first. Record evidence with close.`,
										author: { kind: "person", person: principal.person, name: principal.name },
										requestId: `start-${card.id}`,
									},
									root,
								);
							return session;
						}, ctx),
					);
				},
				start: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const person =
							principal.kind === "person"
								? principal.person
								: await (await root.get(Things, {})).owner({}, root);
						return { session: (await begin(task, { how: "one", person }, root)).session };
					}, ctx),
				set: ({ shaped, after, told }, ctx) =>
					runtime.value.host.root(async (root) => {
						if (after !== undefined) await setAfter(task, after, root);
						await store.track(
							{ task, ...(shaped === undefined ? {} : { shaped }), ...(told === false ? { told: null } : {}) },
							root,
						);
						return null;
					}, ctx),
			};
		},
		{ admit: ({ task }, principal, self) => admitPresent(task, principal, self) },
	);
}

/** Keeps a chat started with “Save to Backlog” as a task: its words are the goal, and no model is asked. */
function serveBacklog(host: FacetHost<PiRoamPrincipal>): void {
	serveStartOption(host, ToBacklog, KeepAsTask, (self) => {
		const runtime = self.registry(ServerRuntime);
		return async ({ session, place, text }, root) => {
			const person = await (await root.get(Things, {})).owner({}, root);
			await taskOf(session, place, nameOf(text) || "Task", { spec: text }, { kind: "person", person }, root);
			// Its run waits for this answer: ended once it has it.
			void runtime.value.host
				.root(async (later) => (await later.get(SessionControl, { session })).stop({}, later), BACKGROUND_CONTEXT)
				.catch(() => undefined);
			return { kind: "end" };
		};
	});
}

export default defineFacet((host) => {
	serveStore(host);
	serveTask(host);
	serveNotes(host);
	serveSessionTasks(host);
	serveBacklog(host);
	serveBoards(host);
	serveProjectLead(host);
	serveWaiting(host);
	serveDelivery(host);
	serveToolSwitches(host, TaskTools, SWITCHES, Switches);
});
