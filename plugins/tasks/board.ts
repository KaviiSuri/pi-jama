// How the page holds a task's board.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type BoardId, BoardKind } from "../../derived/board/contract.ts";

/** The board of task `workspace`; `undefined` until it is known. */
export function useBoardOf(workspace: WorkspaceId): BoardId | undefined {
	const things = useThings(workspace, { kind: BoardKind, from: "here" });
	return things.kind === "ready" ? (things.rows[0]?.thing as BoardId | undefined) : undefined;
}

export const LINE = ["cards", "runs", "desks", "orchestrator"] as const;
export const PAGE = ["info", "cards", "runs", "desks", "orchestrator"] as const;

export const useLine = (workspace: WorkspaceId, board: BoardId | undefined) =>
	useThing(BoardKind, workspace, board, LINE);
export const usePage = (workspace: WorkspaceId, board: BoardId | undefined) =>
	useThing(BoardKind, workspace, board, PAGE);
