import { type SessionId, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import type { Root } from "../../lib/option-server.ts";
import { activeItems } from "../board/shared/cards.ts";
import { canFollow } from "./access.ts";
import { checklistOwner, subtasksOf } from "./facts.ts";
import { boardOf } from "./server.ts";
import { TaskStore } from "./store.ts";
import { infoOf, open, taskLink } from "./work.ts";

export async function readable(task: WorkspaceId, ctx: Root) {
	// Workers hold Tasks in their session, not in the sibling task workspace. As with
	// Tasks.read, the caller must still be in the project (checked by find/tasksIn).
	if (ctx.principal?.kind === "worker") {
		return canFollow(ctx.principal.session, ctx);
	}
	const board = await boardOf(task, ctx);
	return !!board && !!withTicks(board.ref, "read");
}
/** Only the initial snapshot. Later changes are durable conversation inputs, not prompt injections. */
export async function snapshot(session: SessionId, task: WorkspaceId, subtask: number, root: Root) {
	const { now, read } = await open(task, root);
	const { name } = await infoOf(task, root);
	const lines: string[] = [];
	const solo = checklistOwner(now);
	const active = activeItems(now.cards, solo);
	if (subtask === -1) {
		const tracked = await (await root.get(TaskStore, {})).tracked({ task }, root);
		lines.push(
			JSON.stringify({
				task: name,
				link: taskLink(task),
				closed: tracked.closed,
				comment: tracked.comments.at(-1)?.text.slice(0, 400),
			}),
		);
	}
	for (const { card, state, after, desk } of subtasksOf(now)) {
		if (subtask !== -1 && subtask !== card.number) continue;
		const comment = card.comments
			? (await read.card({ card: card.id }, root)).entries.findLast((e) => e.kind === "comment")?.text
			: undefined;
		lines.push(
			JSON.stringify({
				task: name,
				number: card.number,
				title: card.title,
				assignee: card.assignee,
				version: card.assignmentVersion,
				...((card.assignee ?? card.session ?? solo) === session && active.has(card.id)
					? { active: true, instructions: card.excerpt }
					: {}),
				state,
				after,
				wait: card.rest ?? undefined,
				problem: card.problem?.text.slice(0, 400),
				question: desk?.ask?.question.slice(0, 400),
				comment: comment?.slice(0, 400),
				result: card.summary.slice(0, 600) || undefined,
				tests: desk?.tests || undefined,
				pr: card.pr || undefined,
			}),
		);
	}
	return { text: lines.join("\n") };
}
