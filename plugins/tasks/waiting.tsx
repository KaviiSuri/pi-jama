// What waits in the reader's Inbox, read once for the page: a task's row and page say of it what is theirs.
import { RequestInbox, type RequestView } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

const MOST = 100;
let rows: readonly RequestView[] = [];
const told = new Set<() => void>();
const follow = (tell: () => void) => {
	told.add(tell);
	return () => void told.delete(tell);
};

/** Mounted for the page's life: reads the open requests again at each change. */
export function Waiting() {
	const hold = useHeld(RequestInbox, {}, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const run = useRef(action.overlap);
	run.current = action.overlap;
	const plain = held?.plain;
	const revision = held?.data.revision;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision says to read again.
	useEffect(() => {
		if (plain === undefined) return;
		let current = true;
		void run
			.current((ctx) => plain.actionablePage({ limit: MOST }, ctx))
			.then((result) => {
				if (!current || result.kind !== "done") return;
				rows = result.value.rows;
				for (const tell of told) tell();
			});
		return () => {
			current = false;
		};
	}, [plain, revision]);
	return null;
}

/** The open requests that `sessions` raised, oldest first. */
export function useWaiting(sessions: readonly (string | null)[]): readonly RequestView[] {
	const all = useSyncExternalStore(follow, () => rows);
	const key = sessions.join();
	return useMemo(() => {
		const mine = new Set(key.split(","));
		return all.filter((row) => mine.has(row.conversation?.session ?? "-")).toReversed();
	}, [all, key]);
}
