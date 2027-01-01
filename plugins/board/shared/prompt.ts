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
${project !== undefined ? `Board worktree: ${card.worktree} (${card.branch}). Project: ${project}.` : hasFolder ? "Shared project folder." : "No project folder configured."}

Board reports: ${TOOLS}__ready offers tested commits for review; finish records completion without a merge. Questions and reviews go to Inbox.`;
}

/** The section in every request of a card's session. */
export function cardSection(card: Card, blockers: readonly Card[]): string {
	const head = `Subtask #${card.number} “${escaped(card.title)}” (id ${card.id})`;
	if (card.archived) return `${head}: archived.`;
	if (isAbandoned(card)) return `${head}: abandoned.`;
	if (card.stage === "done")
		return `${head}: done${card.landed ? `, landed in ${card.landed.base} as ${card.landed.commit.slice(0, 10)}` : ""}. Further authorized work can continue here without a new card.`;
	return [
		`${head}: ${card.stage}.`,
		card.worktree && `Board checkout: ${card.worktree} (${card.branch}).`,
		card.job && `Job: ${card.job.kind}.`,
		card.problem && `Problem: ${card.problem.kind}.`,
		card.rest && `${card.rest}: ${escaped(card.progress)}.`,
		blockers.length && `Waiting for ${blockers.map((c) => `#${c.number}`).join(", ")}.`,
		card.stage === "review" && `Revisions need fresh review.`,
	]
		.filter(Boolean)
		.join(" ");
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
