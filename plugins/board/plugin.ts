// The maker of the plugin's names: each is `kavii.board.<short>`. Imports nothing of the plugin's, so every
// file declaring a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const boardPlugin = plugin("kavii.board");
