// The memory on the page: the Memory page with its button in the sidebar, and the switches a place sets over what its agents
// get, in that place's Settings.

import "./page/rail.css";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { NeurologyIcon, type ThingViewProps, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { Page as MemoryPage, View as MemoryView, memory as vaultPlugin } from "./contract.ts";
import { messages } from "./messages.ts";
import { MemoryPageView } from "./page/memory.tsx";
import { MemoryButton, OwnRowMark } from "./page/rail.tsx";
import { type MemoryRoute, memoryRoute } from "./page/route.ts";

export default defineFacet((_host, self) => {
	thingPage(self, MemoryPage, {
		title: messages.message("memory"),
		icon: NeurologyIcon,
		views: [
			{
				id: MemoryView,
				title: messages.message("memory"),
				area: "main",
				route: memoryRoute,
				component: View,
			},
		],
	});
	self.contribute(CodingRailSections, [
		{ slot: "header", part: vaultPlugin.id("open"), order: 6, component: MemoryButton },
	]);
	self.contribute(CodingRailRows, [{ kind: MemoryPage.name, icon: OwnRowMark }]);
	self.contribute(Translations, messages.translations);
});

const View = ({ route }: ThingViewProps<typeof MemoryPage, readonly [], MemoryRoute>) => (
	<MemoryPageView route={route} />
);
