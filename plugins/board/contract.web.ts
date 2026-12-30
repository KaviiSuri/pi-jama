// What the tasks plugin draws of this one: the board, a card, its changes and the settings, inside a page of its own.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin, type ViewRoute } from "@earendil-works/pi-roam/v1/web";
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
