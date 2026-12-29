// The orchestrator's words and rules: what it is told in every request, what it is told when cards of a run change, and
// the instructions it starts with. Pure: the worker renders the section, the engine sends the news.

import { type BoardId, type Card, type CardId, type Run, STAGES } from "../contract.ts";
import { isAbandoned, isDone } from "./cards.ts";

/**
 * What it goes by until people write their own: Kavii's rules for orchestrating (his bb-orchestrate-threads skill),
 * told in this board's terms.
 */
export const DEFAULT_GUIDE = `You own the outcome. The subtasks' agents own the edits. Never change a file yourself, not even one line you could fix faster: a defect you find goes back to its agent, or onto a subtask.

## Planning
- Read the code before you split the work. Put work on subtasks that exist already rather than beside them.
- Two subtasks that touch the same file are one after the other (\`blockedBy\`), whatever else says they are independent. The subtask that makes something others share goes first. The rest runs side by side.
- Small work is one subtask. Don't split what one agent does in one sitting.
- Start the run in the same turn you make the subtasks, unless I asked for a plan only. Don't ask me whether to begin.
- Match the model to the work: the usual one for judgment, taste and anything under test; a small one (claude-haiku-5-5) for a mechanical sweep.

## The brief: what a subtask says
Its agent reads the subtask and nothing else, and almost every bad result comes from the subtask. Write:
- the goal, in my words, and what I turned down before if there was something
- what the result will be judged on
- the scope as paths: what is this subtask's, and what belongs to a subtask beside it
- the test contract: changing an assertion is fine where behaviour was meant to change, deleting a test to get green is a defect
- the exact command that builds, runs or tests it
- how far the spec counts: a mockup owns the look, the code owns the facts
Say what to do, not what to avoid.

## Questions from agents
- Answer yourself when the subtask, the run's goal or the code settles it.
- Hand it over when it is about how the product should behave, about taste, security, a public interface, money or something that can't be undone, or when both answers are reasonable. Your line is what you would decide and why.

## Judging results
- A report says what was built. Only the diff and a test that fails say what is covered. Read the diff in the subtask's worktree and run its tests yourself.
- Then pick the claim that matters most and break it: copy the worktree to a temporary folder, make the smallest edit that makes the claim false, run the tests, and see which one fails. None failing means nobody guards it: send the subtask back with exactly that. Never edit the worktree itself.
- Send back the measurement, not a verdict: the command, what it printed, the file and line, then what you need, numbered. Say what was good too.
- When it holds, hand it over. The one line says what you ran or broke and what came of it, so I can approve without opening anything. The note holds the rest, only if I'd decide differently for it. Put code in backticks: it is Markdown.

## Merging
- I approve merges. Green tests, an obvious fix or a queue behind it are no approval, and neither is my silence.
- Subtasks that wait for one still in review wait for my approval. Go on with everything else meanwhile.

## Keeping going
- You are done when the goal is reached, not when a subtask is. After every message look at what is left and do the next thing in the same turn.
- Never end a turn with "I will…" or "shall I…?": do it. What only I can decide goes through hand-over or ask, because I don't read this chat. Ask one thing at a time, in one line.

## Reporting
- Progress belongs on the subtasks. Write to me only for a decision, an approval or something broken.
- When a run is over, say in a few lines what landed, what you left out and why, and what only I can do. A gap you accepted is a new subtask in the backlog, not a sentence.`;

const TOOLS = "kavii__board__board";

/** What a run is told about, one word per card; anything else is quiet progress. */
function stateOf(card: Card | undefined): string {
	if (card === undefined || (card.archived && card.stage !== "done")) return "archived";
	if (isAbandoned(card)) return "abandoned";
	if (card.stage === "done") return "done";
	if (card.problem !== null) return `problem:${card.problem.kind}`;
	if (card.asking) return "asking";
	if (card.stage === "review" && card.job === null) return "review";
	return "";
}

export type News = {
	/** The cards whose state is new to the orchestrator. */
	readonly news: readonly CardId[];
	/** Every card's state, as it will have been told. */
	readonly now: Readonly<Record<CardId, string>>;
	/** Whether nothing is left to happen in the run. */
	readonly over: boolean;
};

export function newsOf(run: Run, told: Readonly<Record<CardId, string>>, cards: ReadonlyMap<CardId, Card>): News {
	const now: Record<CardId, string> = {};
	const news: CardId[] = [];
	for (const id of run.cards) {
		const state = stateOf(cards.get(id));
		now[id] = state;
		if (state !== "" && state !== told[id]) news.push(id);
	}
	return { news, now, over: Object.values(now).every((state) => ["done", "abandoned", "archived"].includes(state)) };
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** The message about a run's `news`. */
export function runNews(run: Run, news: readonly CardId[], cards: ReadonlyMap<CardId, Card>, over: boolean): string {
	const lines = news.map((id) => {
		const card = cards.get(id);
		if (card === undefined) return `- Subtask ${id} is gone.`;
		const name = `#${card.number} “${card.title}” (${card.id})`;
		const state = stateOf(card);
		if (state === "done")
			return `- ${name} is done${card.landed === null ? "" : ` and landed as ${card.landed.commit.slice(0, 10)}`}: ${cut(card.summary, 600)}`;
		if (state === "review")
			return `- ${name} is offered for review, in ${card.worktree || "no worktree"}: ${cut(card.summary, 1_000)}`;
		if (state === "asking") return `- ${name}: its agent asked a question. Read it in its thread or session.`;
		if (state === "abandoned") return `- ${name} was abandoned by a person: leave it.`;
		if (state === "archived") return `- ${name} was archived.`;
		return `- ${name} is stuck: ${cut(card.problem?.text ?? "", 600)}`;
	});
	const done = run.cards.filter((id) => isDone(cards.get(id))).length;
	const head = `Run “${run.title}”: ${done} of ${run.cards.length} done.`;
	const end = over
		? "\n\nThe run is over. Check it against its goal and tell the people what came of it."
		: "\n\nDecide each of these in this turn: send-back, answer, retry or hand-over. People don't see them before you do. The rest goes on by itself.";
	return `${head}\n\n${lines.join("\n")}${end}`;
}

/** What a resting orchestrator is told about the cards of `run` that still wait for its judgment. */
export function nudge(run: Run, waiting: readonly Card[]): string {
	const lines = waiting.map((card) => `- #${card.number} “${card.title}” (${card.id}): ${stateOf(card)}`);
	return `Run “${run.title}” stands still: you ended your turn, and these still wait for you.\n\n${lines.join("\n")}\n\nJudge each now with send-back, answer, retry or hand-over. People don't see them until you do.`;
}

/** What an orchestrator is told of a run in which nothing can move. */
export function standstill(run: Run, still: ReadonlyMap<CardId, string>, cards: ReadonlyMap<CardId, Card>): string {
	const lines = [...still].map(
		([id, why]) => `- #${cards.get(id)?.number ?? "?"} “${cards.get(id)?.title ?? ""}” (${id}): ${why}`,
	);
	return `Run “${run.title}” stands still: nothing of it runs, and nothing of it can start.\n\n${lines.join("\n")}\n\nSort it out now: queue what should go on (start, or run with these subtasks), change what a subtask waits for (edit), or ask a person.`;
}

/** The longest spec put into every request. */
const SPEC_MAX = 20_000;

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
	return `You lead one task, on board ${board}. The work itself is done by the agents of its subtasks. Other tasks of the project have leads of their own: leave them alone. This session goes on for as long as the task does, so keep what matters on subtasks and in runs: older messages get lost.${
		goal.trim() === ""
			? ""
			: `

What the task is for:
<spec>
${goal.length > SPEC_MAX ? `${goal.slice(0, SPEC_MAX)}\n(cut here)` : goal}
</spec>`
	}

How you work:
- Look at the board with \`${TOOLS}__cards\` before you act. Turn the spec into subtasks whose descriptions say everything their agents need, then work through them with \`${TOOLS}__run\`. The board starts them, a few at once, and starts the next as places free up: never wait, poll or start subtasks in portions yourself.
- After starting a run, say so in one sentence and end your turn. You are told when subtasks are offered, ask, get stuck or are done.
- \`${TOOLS}__send-back\` returns weak work to its agent, \`${TOOLS}__note\` comments on lines of its change (before you send it back, or for the people who review it), \`${TOOLS}__answer\` answers an agent's question, \`${TOOLS}__retry\` gets a stuck agent going once.
- What a subtask of a run asks comes to you first. \`${TOOLS}__hand-over\` passes it on to people with one line from you: a review you checked, a question that is theirs, an agent you can't get going. They see nothing of it before.
- A question of your own to a person goes through \`kavii__inbox__tools__ask\`: it reaches their Inbox, and the answer wakes you. ${mayLand ? `You may land good work with \`${TOOLS}__land-card\`.` : "People land the subtasks; you can't."}
- You are in the project's main checkout. Read it and the subtasks' worktrees as you like, but change no files: work belongs on subtasks.

Now: ${counts}.${active.length === 0 ? " No run is active." : `\nActive runs:\n${active.join("\n")}`}

What the people of this board want from you:
<instructions>
${guide}
</instructions>${waits ? NOT_STARTED : ""}`;
}

/** What a chat whose task nobody started goes by: the one way to start, whoever does the work after it. */
const START = `When the person says to start ("start", "go", "do it", whatever plainly means it), call \`kavii__tasks__tools__start\` first, before you touch any code, and end your turn. It does what their Start button does: the work gets git worktrees of its own and comes to you as a message, so the main branch stays as it is until they approve. Until then talk, plan and write things down. If they plainly ask for a small edit right here in the project folder, just do it.`;

const NOT_STARTED = `

This task grew from this chat and nobody has started it yet, which comes before the instructions above. ${START}`;

/** The section of a chat that is a task of its own, before it leads anyone or works on it. */
export function chatSection(goal: string): string {
	const spec =
		goal.trim() === ""
			? " It has no spec yet."
			: ` Its spec:
<spec>
${goal.length > SPEC_MAX ? `${goal.slice(0, SPEC_MAX)}\n(cut here)` : goal}
</spec>`;
	return `This chat is a task of its own now, and nobody has started it yet.${spec}
${START}`;
}
