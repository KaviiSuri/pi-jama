// Pure rules about cards: new ones, their place in a column, what waits for what, and entries for their thread.

import { type EpochMs, epochNow, invalid, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Author, Card, CardId, Desk, Entry, NewCard, Problem, Run, Someone, Stage, Status } from "../contract.ts";
import { ABANDONED, FIRST_STATUSES, SHAPED } from "../contract.ts";
import { messages } from "../messages.ts";

/** The distance new cards keep: room to put others between. */
const GAP = 1024;

/** The first words of a description, on one line. */
export function excerptOf(description: string): string {
	const line = description.replace(/\s+/g, " ").trim();
	return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/** The desk of a board's lead, beside those of its cards. */
export const LEAD = "lead";

/** Whether a card was given up. */
export function isAbandoned(card: Pick<Card, "status">): boolean {
	return card.status === ABANDONED;
}

/** Whether a card's work is done, not merely over. */
export function isDone(card: Pick<Card, "stage" | "status"> | undefined): boolean {
	return card !== undefined && card.stage === "done" && !isAbandoned(card);
}

/** A board's columns with the one for abandoned cards, last: boards of older versions have none stored. */
export function withAbandoned(statuses: readonly Status[]): Status[] {
	const own = statuses.find((status) => status.id === ABANDONED);
	const first = FIRST_STATUSES.find((status) => status.id === ABANDONED)!;
	return [...statuses.filter((status) => status.id !== ABANDONED), own ?? first];
}

/** A stage's first column. A card gets to the abandoned ones by being abandoned alone. */
export function statusOf(statuses: readonly Status[], stage: Stage): string {
	const found = statuses.find((status) => status.stage === stage && status.id !== ABANDONED);
	if (found === undefined)
		throw invalid("args", "kanbanestrator: no column", { message: messages.message("errorColumn") });
	return found.id;
}

/**
 * The column a card shows in. Its own, but for what people look at a board for: what waits for them is in the review
 * column whatever stage it is in, what the lead still looks at (`first`) isn't, and a card told to start is shaped.
 */
export function shownIn(card: Card, statuses: readonly Status[], first: ReadonlySet<CardId>): string {
	if (card.stage === "done" || card.archived) return card.status;
	const yours = needsPeople(card) && !first.has(card.id);
	if (yours) return card.stage === "review" ? card.status : statusOf(statuses, "review");
	if (card.stage === "review") return statusOf(statuses, "working");
	const shaped = card.stage === "backlog" && card.autoStart && statuses.some((status) => status.id === SHAPED);
	return shaped && card.status === statusOf(statuses, "backlog") ? SHAPED : card.status;
}

/** The cards of a column in their order. */
export function inColumn(cards: readonly Card[], status: string): Card[] {
	return cards
		.filter((card) => card.status === status && !card.archived)
		.sort((a, b) => a.order - b.order || a.number - b.number);
}

/** The order that puts `card` before card `before` in `status` (`""`: at the end). */
export function orderFor(cards: readonly Card[], status: string, card: CardId, before: string): number {
	const others = inColumn(cards, status).filter((each) => each.id !== card);
	const at = before === "" ? -1 : others.findIndex((each) => each.id === before);
	if (at === -1) return (others.at(-1)?.order ?? 0) + GAP;
	const next = others[at]!.order;
	return at === 0 ? next - GAP : (others[at - 1]!.order + next) / 2;
}

/** The card's new column and what goes with leaving its stage. */
export function moved(card: Card, statuses: readonly Status[], stage: Stage): Partial<Card> {
	return card.stage === stage ? {} : { stage, status: statusOf(statuses, stage) };
}

export function newCard(
	input: NewCard,
	given: {
		readonly status: string;
		readonly order: number;
		readonly by: Someone | null;
		readonly createdFrom: CardId | null;
		readonly blockedBy: readonly CardId[];
	},
): Card {
	const now = epochNow();
	return {
		id: uuidv7(),
		number: 1,
		title: input.title.trim(),
		excerpt: excerptOf(input.description ?? ""),
		status: given.status,
		stage: "backlog",
		order: given.order,
		labels: [...(input.labels ?? [])],
		archived: false,
		createdAt: now,
		changedAt: now,
		responsible: given.by,
		worker: input.mine && given.by !== null ? given.by : "agent",
		blockedBy: [...given.blockedBy],
		autoStart: input.begin !== "backlog",
		createdFrom: given.createdFrom,
		session: null,
		run: "none",
		asking: false,
		progress: "",
		summary: "",
		job: null,
		problem: null,
		branch: "",
		worktree: "",
		landed: null,
		pr: "",
		cover: null,
		files: 0,
		comments: 0,
	};
}

/** Whether every card this one waits for is done. */
export function unblocked(card: Card, byId: ReadonlyMap<CardId, Card>): boolean {
	return card.blockedBy.every((id) => isDone(byId.get(id)));
}

/**
 * Whether the card's agent takes one of the board's places: it works or is about to. One that waits, for a person or
 * for other cards, gives its place to the next; going on, it may put the board above its number for a while.
 */
export function takesPlace(card: Card, byId: ReadonlyMap<CardId, Card>): boolean {
	return (
		card.stage === "working" &&
		card.worker === "agent" &&
		!card.archived &&
		!card.asking &&
		card.problem === null &&
		unblocked(card, byId)
	);
}

/** The cards waiting for a place, in the order they start: as people ordered them, column by column. */
export function queueOf(cards: readonly Card[], statuses: readonly Status[]): Card[] {
	const column = new Map(statuses.map((status, index) => [status.id, index]));
	return cards
		.filter(
			(card) =>
				card.stage === "backlog" &&
				card.autoStart &&
				card.worker === "agent" &&
				!card.archived &&
				card.job === null &&
				card.problem === null,
		)
		.sort(
			(a, b) =>
				(column.get(a.status) ?? 0) - (column.get(b.status) ?? 0) || a.order - b.order || a.number - b.number,
		);
}

/** Whether any card would wait for itself, through others. */
export function hasCycle(waits: ReadonlyMap<CardId, readonly CardId[]>): boolean {
	const state = new Map<CardId, "open" | "clear">();
	const visit = (id: CardId): boolean => {
		const known = state.get(id);
		if (known !== undefined) return known === "open";
		state.set(id, "open");
		if ((waits.get(id) ?? []).some(visit)) return true;
		state.set(id, "clear");
		return false;
	};
	return [...waits.keys()].some(visit);
}

export function entry(
	author: Author,
	kind: Entry["kind"],
	text: string,
	delivery: Entry["delivery"] = "none",
	at: EpochMs = epochNow(),
): Entry {
	return { id: uuidv7(), at, author, kind, text, delivery };
}

export const BOARD: Author = { kind: "board" };

export function event(text: string, author: Author = BOARD): Entry {
	return entry(author, "event", text);
}

export function problem(kind: Problem["kind"], text: string): Problem {
	return { kind, text: text.slice(0, 8_000) };
}

/** The one state a card shows, the most urgent first. */
export type Mark =
	| "failed"
	| "asking"
	| "stalled"
	| "stopped"
	| "review"
	| "judging"
	| "working"
	| "blocked"
	| "queued"
	| "running"
	| "none";

export function markOf(card: Card, byId: ReadonlyMap<CardId, Card>): Mark {
	if (card.archived) return "none";
	if (card.problem !== null) {
		if (card.problem.kind === "stalled" || card.problem.kind === "stopped") return card.problem.kind;
		return "failed";
	}
	if (card.asking) return "asking";
	if (card.job !== null) return "working";
	if (card.stage === "review") return "review";
	if (card.run === "busy") return "running";
	if (card.stage !== "done" && card.blockedBy.some((id) => !isDone(byId.get(id)))) return "blocked";
	if (card.stage === "backlog" && card.autoStart) return "queued";
	return "none";
}

/** Whether people have to do something about a card, once its lead is through with it. */
export function needsPeople(card: Card): boolean {
	if (card.archived || card.job !== null) return false;
	// Stopped by a person: they know.
	if (card.problem !== null) return card.problem.kind !== "stopped";
	return card.asking || card.stage === "review";
}

/** What a card's session is called: its title, and what it waits for until it starts. */
export function sessionName(card: Card, byId: ReadonlyMap<CardId, Card>): string {
	const waits = card.blockedBy.flatMap((id) => {
		const other = byId.get(id);
		return other === undefined || isDone(other) ? [] : [other.title];
	});
	const after =
		card.session !== null || waits.length === 0
			? ""
			: ` · after ${waits[0]}${waits.length > 1 ? ` and ${waits.length - 1} more` : ""}`;
	return `${card.title}${after}`.slice(0, 200);
}

/** Whether a card asks for a decision now: a question, a review, or an agent that got stuck. */
export function asksNow(card: Card): boolean {
	if (card.archived || card.stage === "done" || card.job !== null) return false;
	if (card.problem !== null) return ["agent", "stalled", "start"].includes(card.problem.kind);
	return card.asking || card.stage === "review";
}

/**
 * The cards whose decision the orchestrator looks at first: those of its active runs it has neither judged nor passed
 * on. Until then they are no work for people. A board without an orchestrator has none.
 */
export function judgedFirst(given: {
	readonly cards: readonly Card[];
	readonly runs: readonly Run[];
	readonly desks: readonly Desk[];
	readonly orchestrator: { readonly session: string | null };
}): ReadonlySet<CardId> {
	if (given.orchestrator.session === null) return new Set();
	const handed = new Set(given.desks.filter((desk) => desk.handed).map((desk) => desk.card));
	const led = new Set(given.runs.filter((run) => run.state === "active").flatMap((run) => run.cards));
	return new Set(
		given.cards.filter((card) => led.has(card.id) && !handed.has(card.id) && asksNow(card)).map((card) => card.id),
	);
}

/**
 * Why nothing of a run can move any more, by card; none while anything runs, is about to, or waits for a person. Worked
 * out from the cards as they are, so nobody has to say it.
 */
export function standsStill(run: Run, cards: readonly Card[], desks: readonly Desk[]): ReadonlyMap<CardId, string> {
	const byId = new Map(cards.map((card) => [card.id, card]));
	const retried = new Set(desks.filter((desk) => (desk.retryAt ?? 0) > 0).map((desk) => desk.card));
	/** Why `card` can't go on; `undefined`: it can, or it is over. */
	const why = (card: Card, seen: ReadonlySet<CardId>): string | undefined => {
		if (card.stage === "done" || card.job !== null || card.run === "busy" || retried.has(card.id)) return undefined;
		if (card.problem !== null || card.asking || card.stage === "review" || card.worker !== "agent") return undefined;
		if (card.stage === "backlog" && !card.autoStart) return "it isn't queued";
		for (const id of card.blockedBy) {
			const other = byId.get(id);
			if (isDone(other) || seen.has(id)) continue;
			if (other === undefined || other.archived || isAbandoned(other))
				return `it waits for ${other === undefined ? "a card that is gone" : `#${other.number}, which was given up`}`;
			const stuck = why(other, new Set([...seen, id]));
			if (stuck !== undefined) return `it waits for #${other.number}, and ${stuck}`;
		}
		return undefined;
	};
	const still = new Map<CardId, string>();
	for (const id of run.cards) {
		const card = byId.get(id);
		if (card === undefined || card.archived || card.stage === "done") continue;
		const reason = why(card, new Set([id]));
		if (reason === undefined) return new Map();
		still.set(id, reason);
	}
	return still;
}

/** What `person` has to do on a board, the most urgent first; `first`: cards the orchestrator still looks at. */
export function todoOf(cards: readonly Card[], person: string, first: ReadonlySet<CardId> = new Set()): Card[] {
	const byId = new Map(cards.map((card) => [card.id, card]));
	const rank = (card: Card): number => {
		if (card.archived || first.has(card.id)) return 0;
		const mark = markOf(card, byId);
		const mine = card.responsible === null || card.responsible.person === person;
		if (mine && mark === "asking") return 1;
		if (mine && mark === "review") return 2;
		if (mine && (mark === "failed" || mark === "stalled")) return 3;
		if (
			mine &&
			mark === "blocked" &&
			card.blockedBy.some((id) => {
				const other = byId.get(id);
				return other !== undefined && !isDone(other) && (other.archived || isAbandoned(other));
			})
		)
			return 4;
		if (card.worker !== "agent" && card.worker.person === person && card.stage !== "done" && mark !== "blocked")
			return 5;
		return 0;
	};
	return cards
		.map((card) => ({ card, rank: rank(card) }))
		.filter((each) => each.rank > 0)
		.sort((a, b) => a.rank - b.rank || a.card.changedAt - b.card.changedAt)
		.map((each) => each.card);
}
