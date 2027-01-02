// Tasks on the server, whoever asks: how one is read, listed, made of a chat and started. A task that waits for other
// tasks and was told to start does so by itself, once they are done.
import {
	contribute,
	epochNow,
	type FacetHost,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Root } from "../../lib/option-server.ts";
import type { Card } from "../board/contract.ts";
import { activeItems, checklistItem, hasCycle, isAbandoned, isDone, LEAD, unblocked } from "../board/shared/cards.ts";
import { type Comment, Task } from "./contract.ts";
import {
	checklistOwner,
	columnOf,
	isFinished,
	isStarted,
	startWords,
	subtaskColumnOf,
	subtasksOf,
	taskStart,
	untouched,
	wholeText,
} from "./facts.ts";
import { messages } from "./messages.ts";
import { tasksPlugin } from "./plugin.ts";
import { boardOf } from "./server.ts";
import { TaskStore, type Told } from "./store.ts";

export const taskLink = (task: string) => `/at/w/${task}?app=pi.coding.app`;
export const cardLink = (task: string, card: string) => `/at/w/${task}/-/~card/${card}?app=pi.coding.app`;

export const infoOf = async (workspace: WorkspaceId, root: Root) =>
	until((await root.get(Workspace, { workspace })).info, () => true, root);

export async function tasksIn(place: WorkspaceId, root: Root) {
	const { rows } = await until((await root.get(Workspace, { workspace: place })).children, () => true, root);
	return rows.filter((row) => row.kind === Task.name).map((row) => ({ task: row.workspace, name: row.name }));
}

/** A task's board as the server holds it, and what is on it now. */
export async function open(task: WorkspaceId, ctx: Root) {
	const board = await boardOf(task, ctx);
	const read = board === undefined ? undefined : withTicks(board.ref, "read");
	const write = board === undefined ? undefined : withTicks(board.ref, "write");
	const manage = board === undefined ? undefined : withTicks(board.ref, "manage");
	const settings = board === undefined ? undefined : withTicks(board.ref, "settings");
	if (read === undefined || write === undefined || manage === undefined || settings === undefined)
		throw new Error("That task has no board.");
	const [cards, runs, desks, orchestrator, info] = await Promise.all([
		until(read.cards, () => true, ctx),
		until(read.runs, () => true, ctx),
		until(read.desks, () => true, ctx),
		until(read.orchestrator, () => true, ctx),
		until(read.info, () => true, ctx),
	]);
	return { read, write, manage, settings, info, now: { cards, runs, desks, orchestrator } };
}

export const isOpen = (card: Card) => !isDone(card) && !isAbandoned(card);

export function assignment(card: Card, solo: Card["session"] | undefined, active: ReadonlySet<string>) {
	const assignee = card.session ?? card.assignee ?? (checklistItem(card) ? solo : undefined);
	return { ...(assignee ? { assignee } : {}), version: card.assignmentVersion ?? 0, active: active.has(card.id) };
}

export type Saved = { readonly spec?: string; readonly labels?: string[]; readonly shaped?: boolean };

/** Makes a task of `session` in `place`: the same chat, one level down, where nothing has started. */
export async function taskOf(
	session: SessionId,
	place: WorkspaceId,
	name: string,
	input: Saved,
	by: { readonly kind: "person"; readonly person: PersonId },
	root: Root,
): Promise<WorkspaceId> {
	const asked = { workspace: place, name: name.slice(0, 120), input, by };
	const { workspace: task } = await makeWorkspace(await root.get(Things, {}), Task, asked, root);
	const board = await boardOf(task, root);
	if (board !== undefined) await withTicks(board.ref, "settings")?.setChat({ session }, root);
	const move = withTicks(await root.get(Workspace, { workspace: place }), "move");
	await move?.moveWorkspace({ workspace: session, to: task }, root);
	return task;
}

/** The unfinished tasks `task` waits for. One that was deleted holds nothing up. */
async function blockersOf(task: WorkspaceId, root: Root): Promise<{ task: WorkspaceId; name: string }[]> {
	const store = await root.get(TaskStore, {});
	const found = [];
	for (const other of (await store.tracked({ task }, root)).after) {
		const info = await infoOf(other, root);
		if (!info.present) continue;
		const [{ now }, tracked] = await Promise.all([open(other, root), store.tracked({ task: other }, root)]);
		if (!isFinished(now, tracked)) found.push({ task: other, name: info.name });
	}
	return found;
}

/** Sets the tasks `task` waits for, all of its own project and none of them waiting for it. */
export async function setAfter(task: WorkspaceId, after: readonly WorkspaceId[], root: Root): Promise<void> {
	const store = await root.get(TaskStore, {});
	const { parent } = await infoOf(task, root);
	const all = parent === null ? [] : await tasksIn(parent, root);
	const waits = new Map<WorkspaceId, readonly WorkspaceId[]>();
	for (const each of all) waits.set(each.task, (await store.tracked({ task: each.task }, root)).after);
	if (after.some((each) => !waits.has(each)))
		throw invalid("args", "tasks: not of this project", { message: messages.message("errorGone") });
	waits.set(task, after);
	if (hasCycle(waits)) throw invalid("args", "tasks: a circle", { message: messages.message("errorCircle") });
	await store.track({ task, after: [...new Set(after)] }, root);
}

/** Keep short checklists self-contained. Large items stay in Tasks, never silently truncated. */
async function workBrief(
	spec: string,
	items: readonly Card[],
	detail: (card: Card) => Promise<string>,
): Promise<string> {
	const goal = spec.length <= 40_000 ? spec : "Read the full spec and comments with kavii__tasks__tools__read({}).";
	if (!items.length) return goal;
	const lines = [
		goal,
		"Checklist: work in dependency order. Close each item with evidence. Read any omitted details with kavii__tasks__tools__read({subtask: N}).",
	];
	const numbers = new Map(items.map((c) => [c.id, c.number]));
	let remaining = 8000;
	for (const [index, item] of items.entries()) {
		const after = item.blockedBy.map((id) => `#${numbers.get(id) ?? "?"}`).join(", ");
		const title = `#${item.number} ${item.title}${after ? ` after ${after}` : ""}`;
		const body = index < 12 && remaining > 0 ? await detail(item) : undefined;
		const line =
			body !== undefined && body.length <= Math.min(1200, remaining)
				? `${title}\n${body}`
				: `${title} (read details)`;
		if (line.length > remaining) {
			lines.push("More items: read the remaining checklist with kavii__tasks__tools__list({}).");
			break;
		}
		lines.push(line);
		remaining -= line.length + 2;
	}
	return lines.join("\n\n");
}

const starting = new Map<WorkspaceId, Promise<void>>();

/**
 * Starts a task, or has it wait for the tasks before it. `lead`: explicitly delegated.
 * Include creating the chat in the critical section. The adoption lock alone
 * protects the assignment but leaves a competing caller's empty chat behind.
 */
export function begin(task: WorkspaceId, told: Told, root: Root) {
	return withStart(task, () => beginOnce(task, told, root));
}

/** Serialize only creation and assignment, never the work itself. */
export async function withStart<T>(task: WorkspaceId, fn: () => Promise<T>) {
	const previous = starting.get(task);
	const turn = Promise.withResolvers<void>();
	starting.set(task, turn.promise);
	try {
		await previous;
		return await fn();
	} finally {
		turn.resolve();
		if (starting.get(task) === turn.promise) starting.delete(task);
	}
}

async function beginOnce(
	task: WorkspaceId,
	told: Told,
	root: Root,
): Promise<{ session: SessionId | null; waitsFor: string[]; alone: boolean; existing?: boolean }> {
	const store = await root.get(TaskStore, {});
	const { write, read, settings, now, info } = await open(task, root);
	const desk = now.desks.find((each) => each.card === LEAD);
	const state = taskStart(now);
	if (state === "started") {
		const session =
			now.orchestrator.session ??
			checklistOwner(now) ??
			now.cards.find((c) => !c.archived && isOpen(c) && c.session)?.session ??
			null;
		return { session, waitsFor: [], alone: false, existing: true };
	}
	if (state === "reserved")
		throw invalid("args", "tasks: Existing assignments or queued work prevent a whole-task start.", {
			message: messages.message("errorStarted"),
		});
	const blockers = await blockersOf(task, root);
	if (blockers.length > 0) {
		if (!(await store.tracked({ task }, root)).told) await store.track({ task, told }, root);
		return { session: null, waitsFor: blockers.map((each) => each.name), alone: false };
	}
	const { comments } = await store.tracked({ task }, root);
	// A manual retry may race the waiter as its last dependency clears.
	told = (await store.queued({ task }, root)) ?? told;
	const { name } = await infoOf(task, root);
	const id = `begin-${epochNow()}`;
	let chat = desk?.seat ?? null;
	const alone = told.how === "one";
	if (!alone) {
		await write.begin({ id, text: startWords(comments) }, root);
		chat = (await until(read.orchestrator, () => true, root)).session;
	} else {
		if (chat === null) {
			const { workspace } = await makeWorkspace(
				await root.get(Things, {}),
				SessionWorkspace,
				{
					workspace: task,
					name,
					input: { nameFromFirstMessage: false },
					by: { kind: "person", person: told.person },
				},
				root,
			);
			chat = sessionOf(workspace);
			await settings.setChat({ session: chat }, root);
		}
		// It gets its worktree before it hears of its work: told first, an agent may begin in the project's own folder.
		const items = now.cards.filter((card) => !card.archived).sort((a, b) => a.number - b.number);
		const description = await workBrief(wholeText(info.goal, comments) || name, items, async (card) => {
			const { description, entries } = await read.card({ card: card.id }, root);
			return [description, ...entries.filter((e) => e.kind === "comment").map((e) => `Comment: ${e.text}`)].join(
				"\n",
			);
		});
		await write.adopt({ title: name.slice(0, 200), description }, root);
	}
	await store.track({ task, closed: false, told: null }, root);
	return { session: chat, waitsFor: [], alone };
}

const LOOK_MS = 3_000;
const AGAIN_MS = 30_000;

/** Starts the tasks that were told to start and waited, once what they wait for is done. */
export function serveWaiting(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, tasksPlugin.id("waiting"), (self) => {
		const store = self.get(TaskStore, {});
		const runtime = self.registry(ServerRuntime);
		const waiting = self.liveQuery(store.told.all, {}, { first: 1_000 });
		self.onLive(async (life) => {
			for (;;) {
				await until(waiting, (now) => now.rows.length > 0, life);
				let wait = LOOK_MS;
				for (const { task, told } of waiting.value.rows)
					try {
						await runtime.value.host.root(async (root) => {
							// A restart in between: it started, and only this wasn't written down.
							const { now } = await open(task, root);
							if (isStarted(now)) await store.track({ task, told: null }, root);
							else if ((await blockersOf(task, root)).length === 0) await begin(task, told, root);
						}, life);
					} catch (error) {
						if (life.abortSignal?.aborted === true) return;
						reportError("tasks: starting a task that waited", error, life);
						wait = AGAIN_MS;
					}
				await new Promise((resolve) => setTimeout(resolve, wait));
			}
		});
	});
}

/** The tasks of project `place` as an issue tracker lists them. */
export async function listOf(place: WorkspaceId, label: string | undefined, closed: boolean, root: Root) {
	const store = await root.get(TaskStore, {});
	const tasks = [];
	for (const { task, name } of await tasksIn(place, root)) {
		const tracked = await store.tracked({ task }, root);
		if (tracked.closed && !closed) continue;
		const { now, info } = await open(task, root);
		const byId = new Map(now.cards.map((card) => [card.id, card]));
		const wrote = (comments: readonly Comment[]) => Math.max(0, ...comments.map((each) => each.at));
		const owned = checklistOwner(now);
		const active = activeItems(now.cards, owned);
		const subtasks = subtasksOf(now)
			.filter(({ card }) => (closed || isOpen(card)) && (label === undefined || card.labels.includes(label)))
			.map(({ card, state }) => ({
				number: card.number,
				title: card.title,
				labels: card.labels,
				state: state === "idle" ? subtaskColumnOf(card, info.statuses) : state,
				blockedBy: card.blockedBy.flatMap((id) => {
					const other = byId.get(id);
					return other === undefined || isDone(other) ? [] : [other.number];
				}),
				claimed: !!card.session || !!card.assignee || (!!owned && checklistItem(card)),
				...assignment(card, owned, active),
				ready: !owned && untouched(card) && unblocked(card, byId),
				comments: card.comments,
				link: cardLink(task, card.id),
			}));
		if (label !== undefined && !tracked.labels.includes(label) && subtasks.length === 0) continue;
		tasks.push({
			task,
			name,
			link: taskLink(task),
			labels: tracked.labels,
			closed: tracked.closed,
			column: columnOf(now, tracked, subtasksOf(now).filter((each) => each.yours).length),
			started: isStarted(now),
			paused: info.config.paused,
			waitsFor: tracked.after.length === 0 ? [] : (await blockersOf(task, root)).map((each) => each.name),
			startsItself: tracked.told,
			comments: tracked.comments.length,
			personWroteAt: wrote(tracked.comments.filter((each) => each.by !== "agent")),
			wroteAt: wrote(tracked.comments),
			subtasks,
		});
	}
	return tasks;
}
