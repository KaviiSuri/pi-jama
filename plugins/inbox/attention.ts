import { type SelectionRow, str } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { inboxPlugin } from "./plugin.ts";

// ReadAt only rises. A separate per-reader override belongs to exactly one answer;
// even an offline device snoozing an old answer cannot hide the next one.
export const Attention = inboxPlugin.mark("attention", str({ max: 40 }), "");
export const Sessions = inboxPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
export type Facts = Pick<SelectionRow, "summary" | "marks" | "attention">;
export function answer(row: Facts) {
	const at = row.summary?.answeredAt;
	return typeof at === "number" ? at : 0;
}
export function override(row: Facts, until: number) {
	return `${answer(row)}:${until}`;
}
export function reminder(row: Facts): number | undefined {
	const value = row.marks[Attention.name];
	if (typeof value !== "string") return;
	const [at, until] = value.split(":").map(Number);
	if (at === answer(row) && until !== undefined && Number.isSafeInteger(until) && until >= 0) return until;
}
export type Status = "failed" | "working" | "unread" | "idle";
export function status(row: Facts, native: Status, now: number): Status | "snoozed" {
	if (native === "failed" || native === "working") return native;
	if (row.attention === "needs-you") return native;
	const until = reminder(row);
	return until === undefined ? native : until > now ? "snoozed" : "unread";
}
export function group<T extends { row: string }>(
	rows: readonly T[],
	requests: readonly { conversation?: { session: string } | null | undefined }[],
	state: (row: T) => Status | "snoozed",
) {
	const asked = new Set(requests.map((r) => r.conversation?.session));
	const groups = { failed: [] as T[], unread: [] as T[], snoozed: [] as T[] };
	for (const row of rows) {
		if (asked.has(row.row)) continue;
		const kind = state(row);
		if (kind !== "idle" && kind !== "working") groups[kind].push(row);
	}
	return groups;
}

export function wakeOrder(a: Facts, b: Facts) {
	return (reminder(a) ?? Infinity) - (reminder(b) ?? Infinity);
}

export type SnoozeUndo = { id: string; until: number; previous: number | undefined; answerAt: number };
export function canUndo(row: Facts, undo: SnoozeUndo, now: number) {
	return answer(row) === undo.answerAt && reminder(row) === undo.until && undo.until > now && row.attention === "none";
}
