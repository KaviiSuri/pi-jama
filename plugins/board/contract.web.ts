// What the tasks plugin draws of this one: the board, a card, its changes and the settings, inside a page of its own.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin, type ViewRoute } from "@earendil-works/pi-roam/v1/web";
import type { Card } from "./contract.ts";
import { boardPlugin } from "./plugin.ts";
import type { AppRoute } from "./web/app/route.ts";

export { type AppRoute, appRoute, MAIN } from "./web/app/route.ts";

/** Board `board` at every address but the page's own (`main`). */
export const BoardFrame = plugin(boardPlugin.name).component<{
	readonly workspace: WorkspaceId;
	readonly board: ThingId;
	readonly name: string;
	readonly route: ViewRoute<AppRoute>;
}>("frame");

/** Optional: a board without the GitHub reader still has its own changes page. */
export type PullRevision = { head: string; base: string; branch: string };
export const PullChanges = plugin("kavii.pulls").component<{
	url: string;
	expected?: PullRevision | undefined;
	onStale: (stale: boolean) => void;
}>("changes");

/** Tasks offers ordinary project agents beside the managed review workflow. */
export const AssignTicket = plugin("kavii.tasks").component<{ workspace: WorkspaceId; card: Card }>("assign-ticket");
