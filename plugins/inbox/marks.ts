import { MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useState } from "react";
import { Attention, answer, type Facts, override, reminder, type SnoozeUndo } from "./attention.ts";
import { pickSnooze } from "./picker.tsx";
export const snoozeEvent = "kavii.inbox.snoozed";
export type Action = "read" | "unread" | "snooze";
type Row = Facts & { row: WorkspaceId };
export function useMarks() {
	const hold = useHeld(MyMarks, {}, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const [error, setError] = useState(false);
	const write = useCallback(
		async (row: Row, action: Action | { restore: number | undefined }, anchor?: HTMLElement) => {
			const until = action === "snooze" ? await pickSnooze(anchor) : undefined;
			if (action === "snooze" && (until === undefined || until <= Date.now())) return;
			if (!held) {
				setError(true);
				return;
			}
			const result = await overlap(async (ctx) => {
				const set = (mark: string, value: string | number) =>
					held.plain.set({ workspace: row.row, row: row.row, mark, value }, ctx);
				if (typeof action === "object") {
					await set(Attention.name, action.restore === undefined ? "" : override(row, action.restore));
				} else if (action === "read") {
					if (markOf(row) === "unread") await set(ReadAt.name, answer(row));
					if (reminder(row) !== undefined) await set(Attention.name, "");
				} else await set(Attention.name, override(row, until ?? 0));
			});
			if (result.kind !== "done") setError(true);
			else if (until !== undefined) {
				// Tasks and Inbox can run in separate plugin bundles. The page hold owns Undo.
				window.dispatchEvent(
					new CustomEvent<SnoozeUndo>(snoozeEvent, {
						detail: { id: row.row, until, previous: reminder(row), answerAt: answer(row) },
					}),
				);
			}
		},
		[held, overlap],
	);
	return { write, error, setError, ready: held !== undefined };
}
/** Re-render when the first snooze expires. No polling. */
export function useClock(sessions: readonly Facts[]) {
	const [tick, wake] = useState(Date.now);
	useEffect(() => {
		let next = Infinity;
		for (const row of sessions) {
			const until = reminder(row);
			if (until !== undefined && until > tick) next = Math.min(next, until);
		}
		if (!Number.isFinite(next)) return;
		const refresh = () => wake(Date.now());
		window.addEventListener("pageshow", refresh);
		document.addEventListener("visibilitychange", refresh);
		const timer = setTimeout(refresh, Math.min(2147483647, Math.max(0, next - Date.now())));
		return () => {
			clearTimeout(timer);
			window.removeEventListener("pageshow", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [sessions, tick]);
	return tick;
}
