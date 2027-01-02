import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveMarks, serveRequestTypes, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { serveAnswers } from "./answers.ts";
import { Attention, Sessions } from "./attention.ts";
import { Ask, AskTools, SWITCHES } from "./contract.ts";
import { serveExplanations } from "./explanations.ts";
import { inboxPlugin } from "./plugin.ts";

/** The switches off, per tools thing. */
const Switches = inboxPlugin.thingValue(AskTools, "switches", {
	...switchesValue(SWITCHES),
	version: 2,
	migrate: (old) => old as string[],
});

export default defineFacet((host, self) => {
	serveMarks(host, [Attention]);
	serveSelections(host, [Sessions]);
	serveToolSwitches(host, AskTools, SWITCHES, Switches);
	serveRequestTypes(self, [Ask]);
	serveAnswers(host);
	serveExplanations(host);
});
