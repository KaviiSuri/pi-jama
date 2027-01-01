// Capture domain changes at commit, not by diffing two polls. Worker activity, delivery
// receipts and Git job steps are not ticket edits: observing them would notify forever.
import { arr, int, obj, SessionId, type Static, str, uuidv7, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Card, Entry } from "../contract.ts";
import type { StoredCard } from "./store.ts";

const eventFields = {
	id: str(),
	task: WorkspaceId,
	number: int(),
	text: str(),
	owners: arr(SessionId),
	direct: arr(SessionId),
	supplement: str(),
};
export const TaskEvent = obj(eventFields);
export type TaskEvent = Static<typeof TaskEvent>;
export function delta(before: object, after: object) {
	const old = new Map(Object.entries(before));
	return Object.fromEntries(
		Object.entries(after).filter(
			([key, value]) => value !== undefined && JSON.stringify(value) !== JSON.stringify(old.get(key)),
		),
	);
}
export function notice(
	task: WorkspaceId,
	data: object,
	number = -1,
	owners: SessionId[] = [],
	direct: SessionId[] = [],
	supplement = "",
): TaskEvent {
	return { id: uuidv7(), task, number, owners, direct, supplement, text: JSON.stringify(data) };
}
function fields({ body: c, inner }: Pick<StoredCard, "body" | "inner">) {
	return {
		title: c.title,
		description: inner.description,
		labels: c.labels,
		status: c.status,
		stage: c.stage,
		blockedBy: c.blockedBy,
		archived: c.archived,
		queued: c.autoStart,
		owner: c.assignee ?? c.session,
		version: c.assignmentVersion ?? 0,
		responsible: c.responsible,
		worker: c.worker,
		summary: c.summary,
		progress: c.progress,
		asking: c.asking,
		waiting: c.rest ?? null,
		pr: c.pr,
		landed: c.landed,
		review: c.review?.id ?? null,
		files: c.files,
		problem: c.problem,
		approval: c.job?.kind === "land" && inner.landedBy ? { by: inner.landedBy, tip: c.review?.tip } : undefined,
	};
}
export function ticketChange(
	previous: StoredCard | undefined,
	next: Pick<StoredCard, "body" | "inner">,
	entries: Entry[],
) {
	const changed = delta(previous ? fields(previous) : {}, fields(next));
	if (!Object.keys(changed).length && !entries.length) return;
	const c = next.body;
	const direct: SessionId[] = [];
	// Native assignments and addressed messages already reach their destination. Keep
	// unrelated fields from a combined edit (e.g. labels alongside a new description).
	let supplement = "";
	if (c.session) {
		const start =
			c.job?.kind === "start" && (previous?.body.job?.kind !== "start" || previous.body.session !== c.session);
		if (start || (!previous && c.autoStart) || entries.some((e) => e.kind === "event" && e.text === "Work started."))
			direct.push(c.session);
		else if (entries.some((e) => e.delivery === "pending")) {
			direct.push(c.session);
			const { description: _description, ...rest } = changed;
			if (Object.keys(rest).length) supplement = JSON.stringify({ number: c.number, title: c.title, changed: rest });
		}
	}
	return {
		data: {
			number: c.number,
			title: c.title,
			changed,
			entries: entries.map(({ kind, author, text }) => ({ kind, author, text })),
		},
		direct,
		supplement,
	};
}
export function ownerOf(card?: Card) {
	return card?.assignee ?? card?.session;
}
