// How the page holds a board: its columns, settings and cards, shared by every component that shows some of it.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Held, useThing } from "@earendil-works/pi-roam/v1/web";
import { type BoardId, BoardKind, type CardId, type Desk, NO_DESK } from "../contract.ts";
import { judgedFirst } from "../shared/cards.ts";

export const BOARD_READ = [
	"info",
	"cards",
	"atOnce",
	"orchestrator",
	"runs",
	"changes",
	"notes",
	"desks",
	"atOnceAll",
] as const;

export type BoardHeld = Held<(typeof BoardKind)["contract"], typeof BOARD_READ>;

/** The cards of a board its orchestrator looks at before people do. */
export const firstOf = (held: BoardHeld): ReadonlySet<CardId> => judgedFirst(held.data);

/** What stands beside a card: see `Desk`. */
export const deskOf = (held: BoardHeld, card: CardId): Desk =>
	held.data.desks.find((desk) => desk.card === card) ?? { card, ...NO_DESK };

export function useBoard(workspace: WorkspaceId, thing: ThingId | undefined) {
	return useThing(BoardKind, workspace, thing as BoardId | undefined, BOARD_READ);
}
