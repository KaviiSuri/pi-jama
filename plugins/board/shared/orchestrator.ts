// The orchestrator's words and rules: what it is told in every request, what it is told when cards of a run change, and
// the instructions it starts with. Pure: the worker renders the section, the engine sends the news.

import { type BoardId, type Card, type Desk, type Run, STAGES } from "../contract.ts";
import { isAbandoned, isDone } from "./cards.ts";

export const DEFAULT_GUIDE = `Delegate only independent work. Give each worker its scope, acceptance criteria, and verification command. Keep overlapping edits sequential. Review evidence against the goal; return concrete defects, not status requests. People approve merges.`;

const TOOLS = "kavii__board__board";

/** What a run is told about, one word per card; anything else is quiet progress. */
function stateOf(card: Card | undefined): string {
	if (card === undefined || (card.archived && card.stage !== "done")) return "archived";
	if (isAbandoned(card)) return "abandoned";
	if (card.stage === "done") return "done";
	if (card.problem !== null) return `problem:${card.problem.kind}`;
	if (card.asking) return "asking";
	if (card.rest) return card.rest;
	if (card.stage === "review" && card.job === null) return "review";
	return "";
}

/** Terminal run receipts carry the evidence. Task updates cover intermediate changes. */
export function cardResult(board: BoardId, card: Card, desk?: Desk): string | undefined {
	const outcome = isDone(card) ? "done" : isAbandoned(card) ? "abandoned" : card.archived ? "archived" : undefined;
	if (!outcome) return undefined;
	const summary = card.summary.trim() || desk?.changed?.trim() || "";
	const evidence = [desk?.tests, desk?.checks && desk.checks !== "none" ? `PR checks: ${desk.checks}` : ""]
		.filter(Boolean)
		.join("; ");
	return [
		`#${card.number} ${card.title}: ${outcome}`,
		summary.length > 1200 ? `${summary.slice(0, 1200)}… (see card for full report)` : summary,
		`Evidence: ${evidence || "no separate test report"}`,
		`Uncertainty: ${card.landed?.note || card.problem?.text || (outcome === "done" ? "not separately reported" : "completion unverified")}`,
		`Artifact: ${[card.pr, card.landed?.commit].filter(Boolean).join(" ") || "no recorded PR or commit"}`,
		`Record: ${TOOLS}__card({board:"${board}", card:"${card.id}"})`,
	]
		.filter(Boolean)
		.join("\n");
}

/** The longest spec put into every request. */
const SPEC_MAX = 20_000;

function specSection(goal: string): string {
	if (!goal.trim()) return "";
	return `
<spec>
${goal.length > SPEC_MAX ? `${goal.slice(0, SPEC_MAX)}\n(Full spec: kavii__tasks__tools__read({}))` : goal}
</spec>`;
}

/** The section in every request of the orchestrator's session. */
export function orchestratorSection(given: {
	readonly board: BoardId;
	readonly guide: string;
	/** What the task is for. */
	readonly goal: string;
	readonly runs: readonly Run[];
	readonly cards: readonly Card[];
	readonly mayLand: boolean;
	/** Grown from a chat, and nobody started it yet. */
	readonly waits: boolean;
}): string {
	const { board, guide, goal, runs, cards, mayLand, waits } = given;
	const byId = new Map(cards.map((card) => [card.id, card]));
	const counts = STAGES.map(
		(stage) =>
			`${cards.filter((card) => card.stage === stage && !card.archived && !isAbandoned(card)).length} ${stage}`,
	).join(", ");
	const active = runs
		.filter((run) => run.state === "active")
		.map((run) => {
			const states = run.cards.map((id) => {
				const card = byId.get(id);
				return `#${card?.number ?? "?"} ${stateOf(card) || (card?.stage ?? "gone")}`;
			});
			return `- “${run.title}”. Goal: ${run.goal}\n  ${states.join(", ")}`;
		});
	return `You coordinate board ${board}. Leave the main checkout unchanged.${specSection(goal)}

For authorized delegation use ${TOOLS}__run, then end the turn. Task updates and results arrive here. Leave questions, failures and reviews in Inbox for the person. A notification does not authorize work. Don't poll, duplicate requests or contact workers outside the board. ${mayLand ? "Follow the board's merge permissions." : "People land changes."}

Now: ${counts}.${active.length === 0 ? " No run is active." : `\nActive runs:\n${active.join("\n")}`}

What the people of this board want from you:
<instructions>
${guide}
</instructions>${waits ? NOT_STARTED : ""}`;
}

const NOT_STARTED = `

This task hasn't begun. Answer questions and plan here. On authorization to begin, call kavii__tasks__tools__start once and end the turn. If already queued, wait. Don't edit before the assignment arrives.`;

export function chatSection(goal: string): string {
	return `This chat is a tracked task.${NOT_STARTED}${specSection(goal)}`;
}
