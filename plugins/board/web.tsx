// The plugin on the page: its board as a part other pages draw, its settings, and the forms of what it asks people.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	Components,
	componentOf,
	requestForm,
	type ThingSettingsProps,
	thingPage,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { BoardKind, Review, Trouble } from "./contract.ts";
import { BoardFrame } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { BoardAt } from "./web/app/board-page.tsx";
import { BoardMake, BoardSettings } from "./web/board/settings.tsx";
import { BOARD_READ } from "./web/board-hold.ts";
import { ReviewForm, TroubleForm } from "./web/requests.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(BoardFrame, BoardAt)]);
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: ViewColumn2Icon,
		views: [],
		make: { component: BoardMake },
		settings: { component: SettingsPart, read: BOARD_READ },
	});
	requestForm(self, Review, ReviewForm);
	requestForm(self, Trouble, TroubleForm);
	self.contribute(Translations, messages.translations);
});

function SettingsPart({ workspace, held }: ThingSettingsProps<typeof BoardKind, typeof BOARD_READ>) {
	return <BoardSettings held={held} workspace={workspace} />;
}
