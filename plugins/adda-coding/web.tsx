import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ChatBubbleIcon, NotAvailable, plugin, useComponent } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "../adda/contract.ts";
import { ConversationPanel } from "../adda/contract.web.ts";

const token = plugin("kavii.adda-coding").sidePart<undefined>("chat");
// Only visibility crosses the host boundary, never session data.
function AddaTab() {
	const shown = usePaneShown();
	const Panel = useComponent(ConversationPanel);
	return Panel ? <Panel shown={shown} /> : <NotAvailable />;
}
export default defineFacet((_, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token,
			title: messages.message("app"),
			icon: ChatBubbleIcon,
			placement: "beside",
			keepMounted: true,
			component: AddaTab,
		}),
	]);
});
