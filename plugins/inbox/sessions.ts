import { PI_WORKSPACE, type SelectionRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useSelection } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { Sessions } from "./attention.ts";

const EMPTY: readonly SelectionRow<WorkspaceId>[] = [];

/** The reader's live session rows, including their marks, across projects and tasks. */
export function useSessions(): readonly SelectionRow<WorkspaceId>[] {
	const list = useSelection(Sessions, { workspace: PI_WORKSPACE, screen: Sessions.name });
	const { run, pending } = useAction();
	const requested = useRef<typeof list | undefined>(undefined);
	// A live update can arrive before more() settles. Continue from the latest window, once per answer.
	useEffect(() => {
		if (list.kind !== "ready" || !list.moreAfter || pending || requested.current === list) return;
		requested.current = list;
		void run(list.more);
	}, [list, pending, run]);
	return list.kind === "ready" ? list.rows : EMPTY;
}
