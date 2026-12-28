import { collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, thingPage, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { ComplaintsPage, ComplaintsView, ComplaintTools, SWITCHES } from "./contract.ts";
import { messages } from "./messages.ts";
import { ComplaintsScreen, OpenCount } from "./page.tsx";
import { complaintsPlugin } from "./plugin.ts";
import { ComplaintsRow, ComplaintsTile } from "./ways.tsx";

export default defineFacet((_host, self) => {
	collect(self, CodingRailRows, [{ kind: ComplaintsPage.name, line: OpenCount }]);
	// Below Search, which has order 2.
	collect(self, CodingRailSections, [
		{ slot: "header", part: complaintsPlugin.id("row"), order: 3, component: ComplaintsRow },
	]);
	homePart(self, { slot: "tile", part: complaintsPlugin.id("tile"), component: ComplaintsTile });
	thingPage(self, ComplaintsPage, {
		title: messages.message("complaints"),
		icon: WarningIcon,
		views: [{ id: ComplaintsView, title: messages.message("complaints"), area: "main", component: ComplaintsScreen }],
	});
	switchesPage(self, ComplaintTools, {
		title: messages.message("toolsTitle"),
		icon: WarningIcon,
		makeRow: CheckRow,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		switches: SWITCHES,
		labels: {
			complain: { label: messages.message("toolComplain") },
			list: { label: messages.message("toolList") },
			fix: { label: messages.message("toolFix") },
		},
	});
	self.contribute(Translations, messages.translations);
});
