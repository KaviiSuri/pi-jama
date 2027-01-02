import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ChatBubbleIcon, NotAvailable, plugin, useComponent } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "../adda/contract.ts";
import { ConversationPanel } from "../adda/contract.web.ts";

const token = plugin("kavii.adda-coding").sidePart<undefined>("chat");
// No route piece or pass-through props: Coding knows only that the tab is open.
function AddaTab() {
	const Panel = useComponent(ConversationPanel);
	return Panel ? <Panel /> : <NotAvailable />;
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
