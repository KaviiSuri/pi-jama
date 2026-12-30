// What agents read: the assignment a card's session starts with, and the section that says, in every request, which card
// it is on and where that stands. Words of people and other agents are escaped, so they can't pass for the board's own.

import type { Card, Entry } from "../contract.ts";
import { isAbandoned } from "./cards.ts";

/** Text safe inside an element or a double-quoted attribute. */
export function escaped(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const TOOLS = "kavii__board__board";

function by(entry: Entry): string {
	if (entry.author.kind === "person") return entry.author.name;
	return entry.author.kind === "agent" ? "an agent" : "the board";
}

/** The first message of a card's session. */
export function assignment(given: {
	readonly board: string;
	readonly card: Card;
	readonly description: string;
	readonly entries: readonly Entry[];
	readonly files: readonly { readonly id: string; readonly name: string; readonly mime: string }[];
	/** What the cards it waited for did. */
	readonly before: readonly Card[];
	/** The project folder a worktree was made from; none: the agent works in the project folder itself. */
	readonly project: string | undefined;
	/** Whether the board has a project folder at all. */
	readonly hasFolder: boolean;
}): string {
	const { board, card, description, entries, files, before, project, hasFolder } = given;
	const said = entries.filter((entry) => entry.kind !== "event");
	const maker = card.createdFrom === null ? "" : ' written-by="another agent"';
	const parts = [
		`<card board="${escaped(board)}" id="${escaped(card.id)}" number="${card.number}"${maker}>`,
		`<title>${escaped(card.title)}</title>`,
		description.trim() === "" ? undefined : `<description>\n${escaped(description)}\n</description>`,
		...said.map((entry) => `<comment by="${escaped(by(entry))}">${escaped(entry.text)}</comment>`),
		...files.map(
			(file) => `<attachment file="${escaped(file.id)}" name="${escaped(file.name)}" type="${escaped(file.mime)}"/>`,
		),
		...before.map(
			(other) =>
				`<done-before number="${other.number}" title="${escaped(other.title)}">${escaped(other.summary)}</done-before>`,
		),
		"</card>",
	].filter((part) => part !== undefined);
	return `You are the agent for this subtask. Do what it asks.

${parts.join("\n")}
${files.length === 0 ? "" : `\nLook at the attachments first: pictures come with this message, and \`${TOOLS}__attachment\` opens any of them.\n`}
${project !== undefined ? IN_WORKTREE(project) : hasFolder ? IN_PLACE : NO_FOLDER}

Test and offer committed changes with ${TOOLS}__ready (changed and tests: one line each). Attach screenshots for visible changes. Finish only when complete without changes. Use ${TOOLS}__ask once for a human step or ${TOOLS}__wait_for to park without a request. Never submit missing observations for review.`;
}

const IN_PLACE = "You work in the project's own folder, which others may use too. Touch only what this subtask needs.";

const NO_FOLDER =
	"This board has no project folder, so nobody made you a git worktree. If the work belongs in a repository, find it, make a worktree and a branch of your own there with `git worktree add`, and leave its checkout alone. The board can't merge that branch: name it and its folder in `summary` when you offer it.";

function IN_WORKTREE(project: string): string {
	return `You work in a git worktree of your own, on a branch of your own. Commit your work there as you go; the board merges it. Don't merge into the base branch, push or remove the worktree yourself. Leave the project's main checkout, ${project}, alone. If instructions such as AGENTS.md reach you from both folders, your worktree's copy counts.`;
}

/** The section in every request of a card's session. */
export function cardSection(card: Card, blockers: readonly Card[]): string {
	const head = `This session belongs to subtask #${card.number} “${card.title}” (id ${card.id}).`;
	if (card.archived) return `${head} The subtask is archived: don't work on it any more.`;
	if (isAbandoned(card)) return `${head} People abandoned the subtask: don't work on it any more.`;
	if (
		card.stage === "backlog" ||
		(card.job?.kind === "start" && card.job.step !== "session") ||
		card.problem?.kind === "start"
	)
		return `${head} Wait for the board's assignment message before editing or reporting. End this turn so the board can move this session safely. Never edit the main checkout.`;
	switch (card.stage) {
		case "done":
			return `${head} The subtask is done${card.landed === null ? "" : ` and landed in ${card.landed.base} as ${card.landed.commit.slice(0, 10)}`}. Answer questions here without starting work. Never edit the main checkout or overwrite unsaved work. For a requested change (including “fix it”), keep this chat unless asked to delegate. Choose the checkout by context: check Git status and PR state. Normally use your existing isolated worktree and branch from the current base after a merge. If it is missing, unsafe or you need parallel isolation, you can prepare another worktree. Before editing, register your choice with \`${TOOLS}__follow_up\` (card ${card.id}, title, description, worktree root, branch), then end this turn for the new assignment and separate review.`;
		case "review":
			return `${head} You offered it for review. For revisions to this open change, normally keep this branch, worktree and PR. Answer questions without changes. After requested revisions, commit and use \`${TOOLS}__ready\` again.`;
		case "working": {
			const waits =
				blockers.length === 0 ? "" : ` It waits for ${blockers.map((each) => `#${each.number}`).join(", ")}.`;
			if (card.rest)
				return `${head} ${card.progress}. Only resume on new evidence or explicit instruction; use progress to resume.`;
			return `${head}${waits} Report with board tools (omit board and card): ready for code review, finish if done without changes, block for dependencies, ask for human input or wait_for to park. No direct messages.`;
		}
	}
}

/** What an agent is told when landing hands the card back. */
export function handedBack(why: "conflict" | "checks" | "dirty", base: string, text: string): string {
	switch (why) {
		case "conflict":
			return `Landing stopped: ${text}\n\nMerge \`${base}\` into your branch, resolve the conflicts so that both changes keep working, test, commit, and use ready again.`;
		case "checks":
			return `Landing stopped because a check failed on the result merged with \`${base}\` (your branch now contains it):\n\n${text}\n\nFix it, commit, and use ready again.`;
		case "dirty":
			return `Landing stopped. ${text}\n\nCommit what belongs to the subtask, remove what doesn't, and use ready again.`;
	}
}
