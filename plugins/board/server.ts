// The plugin on the server: its store, its files, the board kind and the engine.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { Review, Trouble } from "./contract.ts";
import { serveBoards } from "./server/board-object.ts";
import { serveEngine } from "./server/engine.ts";
import { serveFiles } from "./server/files.ts";
import { serveStore } from "./server/store.ts";
import { serveViewer } from "./server/viewer-route.ts";

export default defineFacet((host, self) => {
	serveStore(host);
	serveFiles(host);
	serveBoards(host);
	serveRequestTypes(self, [Review, Trouble]);
	serveEngine(host);
	serveViewer(host);
});
