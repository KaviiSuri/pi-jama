// Where a task stands, worked out from its board: no model is asked. The page and the sidebar say the same.
import type { Reference } from "@earendil-works/pi-roam/v1";
import {
	ABANDONED,
	type BoardKind,
	type Card,
	type CardId,
	type Desk,
	SHAPED,
	type Status,
} from "../board/contract.ts";
import {
	checklistItem,
	isAbandoned,
	isDone,
	LEAD,
	markOf,
	needsPeople,
	reservedBy,
	shownIn,
} from "../board/shared/cards.ts";
import type { Comment, Tracked } from "./contract.ts";

export type State =
	| "done"
	| "abandoned"
	| "running"
	| "review"
	| "asking"
	| "trouble"
	| "checking"
	| "landing"
	| "pr"
	| "queued"
	| "waits"
	| "stopped"
	| "idle";

type Value<K extends "cards" | "runs" | "desks" | "orchestrator"> = NonNullable<
	Reference<typeof BoardKind.contract>[K]
>["value"];
export type BoardNow = {
	readonly cards: Value<"cards">;
	readonly runs: Value<"runs">;
	readonly desks: Value<"desks">;
	readonly orchestrator: Value<"orchestrator">;
};

export type Subtask = {
	readonly card: Card;
	readonly state: State;
	/** What it waits for, by title. */
	readonly after: readonly string[];
	/** Whether it waits for the reader. */
	readonly yours: boolean;
	/** Its session: the one it works in, or the one that waits for its start. */
	readonly session: Card["session"];
	readonly desk: Desk | undefined;
};

/** A task's subtasks as they stand, in the order they were made; given up or archived ones last or left out. */
export function subtasksOf(now: BoardNow): Subtask[] {
	const live = now.cards.filter((card) => !card.archived);
	const byId = new Map<CardId, Card>(now.cards.map((card) => [card.id, card]));
	const desks = new Map(now.desks.map((desk) => [desk.card, desk]));

	const stateOf = (card: Card): State => {
		if (isDone(card) && card.problem === null) return "done";
		if (isAbandoned(card)) return "abandoned";
		if (card.rest && card.stage === "working" && !card.problem) return "waits";
		if (card.problem !== null) return card.problem.kind === "stopped" ? "stopped" : "trouble";
		if (card.asking) return "asking";
		if (card.job?.kind === "pr") return "pr";
		if (card.job?.kind === "land") return "landing";
		if (card.stage === "review") return "review";
		if (card.stage === "working") return "running";
		const mark = markOf(card, byId);
		if (mark === "blocked") return "waits";
		if (card.assignee) return "running";
		return mark === "queued" ? "queued" : "idle";
	};
	return live
		.sort((a, b) => Number(isAbandoned(a)) - Number(isAbandoned(b)) || a.number - b.number)
		.map((card) => ({
			card,
			state: stateOf(card),
			after: card.blockedBy.flatMap((id) => {
				const other = byId.get(id);
				return other === undefined || isDone(other) ? [] : [other.title];
			}),
			yours: needsPeople(card),
			session: card.session ?? card.assignee ?? desks.get(card.id)?.seat ?? null,
			desk: desks.get(card.id),
		}));
}

/** Every session of a task: its lead's and its subtasks'. */
export const sessionsOf = (now: BoardNow): readonly (string | null)[] => [
	now.orchestrator.session,
	chatOf(now),
	...subtasksOf(now).map((each) => each.session),
];

export type Counts = {
	readonly all: number;
	readonly done: number;
	readonly running: number;
	readonly waiting: number;
	readonly checking: number;
	readonly yours: number;
};

export function countsOf(subtasks: readonly Subtask[]): Counts {
	const live = subtasks.filter((each) => each.state !== "abandoned");
	const count = (...states: State[]) => live.filter((each) => states.includes(each.state)).length;
	return {
		all: live.length,
		done: count("done"),
		running: count("running", "landing", "pr"),
		waiting: count("queued", "waits", "idle", "stopped"),
		checking: count("checking"),
		yours: live.filter((each) => each.yours).length,
	};
}

/** Checklist items are part of the solo worker's assignment, not available for a second claim. */
export const checklistOwner = (now: BoardNow) =>
	reservedBy(
		now.desks.find((d) => d.card === LEAD),
		now.orchestrator.session,
		now.cards,
	);

/** Whether nothing of a task is left to do. */
export const isOver = (counts: Counts): boolean => counts.all > 0 && counts.done === counts.all;

/** What whoever begins a task is told: its spec is in their instructions, what was said on it since is not. */
export function startWords(comments: readonly Comment[]): string {
	const said = comments.map(({ by, text }) => `**${by}:**\n${text}`).join("\n\n");
	return `Delegation requested. You remain the lead. Review the results and report back here. Use existing subtasks. Create only what's needed to assign uncovered work, then run it.${said === "" ? "" : `\n\nSaid on it so far:\n\n${said}`}`;
}

/** The same for one agent that does all of it, who reads nothing else. */
export const wholeText = (spec: string, comments: readonly Comment[]): string =>
	[spec, ...comments.map(({ by, text }) => `**${by}:**\n${text}`)]
		.filter((part) => part.trim() !== "")
		.join("\n\n---\n\n");

export const untouched = (card: Card) => checklistItem(card) && !card.assignee;

/** A claim or queued card prevents a competing whole-task start without implying execution. */
export function taskStart(now: BoardNow): "available" | "reserved" | "started" {
	const lead = now.desks.find((desk) => desk.card === LEAD);
	if (lead?.begun || (now.orchestrator.session !== null && !lead?.seat)) return "started";
	let reserved = false;
	for (const card of now.cards) {
		if (card.archived) continue;
		if (card.session !== null || card.job !== null) return "started";
		if (!untouched(card)) reserved = true;
	}
	return reserved ? "reserved" : "available";
}
export const isStarted = (now: BoardNow) => taskStart(now) === "started";

/** Workflow progress is independent of a managed start and outlasts an agent turn. */
export const hasProgress = (now: BoardNow) =>
	now.cards.some((c) => !c.archived && !isAbandoned(c) && (c.assignee || isDone(c)));

/** The chat a task grew from. */
export const chatOf = (now: BoardNow): string | null => now.desks.find((desk) => desk.card === LEAD)?.seat ?? null;

/** Whether nothing of a task is left to wait for. */
export const isFinished = (now: BoardNow, tracked: Tracked): boolean =>
	tracked.closed || isOver(countsOf(subtasksOf(now)));

/** The columns of both boards; `abandoned` is behind a filter and of subtasks alone, `idle` of chats alone. */
export type Column = "backlog" | "shaped" | "running" | "needs" | "idle" | "done" | "abandoned";

/**
 * Where a chat that is no task stands on its project's board, by its mark in the sidebar. A quiet one is never `done`:
 * nobody said that it is. `asks`: how many of its requests wait in the Inbox.
 */
export function chatColumnOf(mark: "failed" | "working" | "unread" | "idle", asks: number): Column {
	if (asks > 0) return "needs";
	return mark === "working" ? "running" : mark === "failed" ? "needs" : "idle";
}

/** Where a task stands on its project's board. `asks`: how many of its sessions wait in the Inbox. */
export function columnOf(now: BoardNow, tracked: Tracked, asks: number): Column {
	if (asks > 0) return "needs";
	if (isFinished(now, tracked)) return "done";
	if (isStarted(now) || hasProgress(now)) return "running";
	return tracked.shaped || tracked.told ? "shaped" : "backlog";
}

/** Where a subtask stands: its column on its task's own board, whose names people may change. */
export function subtaskColumnOf(card: Card, statuses: readonly Status[]): Column {
	const id = shownIn(card, statuses);
	if (id === SHAPED) return "shaped";
	if (id === ABANDONED) return "abandoned";
	const stage = statuses.find((status) => status.id === id)?.stage ?? card.stage;
	return stage === "working" ? "running" : stage === "review" ? "needs" : stage;
}
