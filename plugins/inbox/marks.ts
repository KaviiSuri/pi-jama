import { MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect, useState } from "react";
import { Attention, answer, type Facts, override, reminder } from "./attention.ts";
export type Action = "read" | "unread" | "snooze";
type Row = Facts & { row: WorkspaceId };
export function useMarks() {
	const hold = useHeld(MyMarks, {}, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const [error, setError] = useState(false);
	const write = useCallback(
		async (row: Row, action: Action) => {
			if (!held) {
				setError(true);
				return;
			}
			const result = await overlap(async (ctx) => {
				const set = (mark: string, value: string | number) =>
					held.plain.set({ workspace: row.row, row: row.row, mark, value }, ctx);
				if (action === "read") {
					if (markOf(row) === "unread") await set(ReadAt.name, answer(row));
					if (reminder(row) !== undefined) await set(Attention.name, "");
				} else await set(Attention.name, override(row, action === "snooze" ? Date.now() + 3600000 : 0));
			});
			if (result.kind !== "done") setError(true);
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
		const timer = setTimeout(() => wake(Date.now()), Math.min(2147483647, Math.max(0, next - Date.now())));
		return () => clearTimeout(timer);
	}, [sessions, tick]);
	return tick;
}
