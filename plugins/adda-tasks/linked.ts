import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Card } from "../board/contract.ts";

type Room = { workspace: WorkspaceId; name: string };
export type Source = Room & { root: number };
// Rebuild from current holds. A revoked room removes just its own references;
// the task disappears only when its last visible source does.
export function grouped(rooms: readonly (Room & { links: readonly { root: number; task: WorkspaceId }[] })[]) {
	const byTask = new Map<WorkspaceId, Source[]>();
	for (const { workspace, name, links } of rooms)
		for (const { root, task } of links) {
			const sources = byTask.get(task) ?? [];
			sources.push({ workspace, name, root });
			byTask.set(task, sources);
		}
	return byTask;
}
export function mine(card: Pick<Card, "worker" | "responsible" | "archived">, person: PersonId) {
	return (
		!card.archived &&
		(card.responsible?.person === person || (card.worker !== "agent" && card.worker.person === person))
	);
}
