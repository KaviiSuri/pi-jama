import { collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ChatBubbleIcon, CheckRow, InboxIcon, pageHold, requestForm } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart, SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { ArchiveUndo } from "./archive-undo.tsx";
import { AskForm } from "./ask-form.tsx";
import { Ask, AskTools, SWITCHES } from "./contract.ts";
import { can, change, FeedHold, HeaderActions, SnoozedRail } from "./feed.tsx";
import { messages } from "./messages.ts";
import { SnoozeMenu, SnoozeSettings } from "./picker.tsx";
import { inboxPlugin } from "./plugin.ts";
import { QuietSections } from "./quiet.ts";
import { InboxRow, InboxTile } from "./row.tsx";
export default defineFacet((host, self) => {
	host.serve(QuietSections, { compose: (table) => table.map((row) => row.value) });
	pageHold(self, FeedHold);
	pageHold(self, SnoozeMenu);
	pageHold(self, ArchiveUndo);
	preferenceSection(self, {
		name: "snooze",
		title: messages.message("presets"),
		icon: InboxIcon,
		component: SnoozeSettings,
	});
	// Coding's own session frame has no header slot; placed frames do.
	composerPart(self, {
		slot: "below",
		part: inboxPlugin.id("remind"),
		component: ({ where }) => (where.session === undefined ? null : <HeaderActions session={where.session} />),
	});
	collect(self, SessionParts, [{ slot: "header", part: inboxPlugin.id("read"), component: HeaderActions }]);
	collect(
		self,
		CodingRailActions,
		(["read", "unread", "snooze"] as const).map((action, i) => ({
			id: inboxPlugin.id(action),
			order: 72 + i,
			title: messages.message(action === "unread" ? "markUnread" : action),
			appliesTo: (row) => row.kind === "workspace" && can(row.workspace, action),
			run: async (row) => {
				if (action !== "snooze") return change(row.workspace, action);
				// Let the native row menu close before opening its time choices.
				const anchor =
					document.querySelector<HTMLElement>('[data-coding-action="kavii.inbox.snooze"]') ??
					document.querySelector<HTMLElement>(`a[data-coding-row="${CSS.escape(row.workspace)}"]`);
				void change(row.workspace, action, anchor ?? undefined);
			},
		})),
	);
	collect(self, CodingRailSections, [
		{ slot: "header", part: inboxPlugin.id("row"), order: 1, component: InboxRow },
		{ slot: "body", part: inboxPlugin.id("snoozed"), order: 80, component: SnoozedRail },
	]);
	homePart(self, { slot: "tile", part: inboxPlugin.id("tile"), component: InboxTile });
	requestForm(self, Ask, AskForm, { icon: ChatBubbleIcon });
	switchesPage(self, AskTools, {
		title: messages.message("toolsTitle"),
		icon: InboxIcon,
		makeRow: CheckRow,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		switches: SWITCHES,
		labels: { clarify: { label: messages.message("toolClarify") }, ask: { label: messages.message("toolAsk") } },
	});
	self.contribute(Translations, messages.translations);
});
