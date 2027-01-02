import { collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { DeleteIcon, pageHold, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages as outside } from "../../vendor/worktree/messages.ts";
import { TitleBarWorktree } from "../../vendor/worktree/worktree.tsx";
import { CleanupOpener, CleanupScreen, openCleanup } from "./cleanup.tsx";
import { CleanupPage, CleanupView } from "./contract.ts";
import { messages } from "./messages.ts";
import { WorktreeControl } from "./picker.tsx";
import { chatWorktreePlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: chatWorktreePlugin.id("option"), component: WorktreeControl });
	// The outside plugin's branch in the title bar, with the button that removes a worktree; its menu entry is left out.
	pageHold(self, TitleBarWorktree);
	thingPage(self, CleanupPage, {
		title: messages.message("cleanup"),
		icon: DeleteIcon,
		views: [{ id: CleanupView, title: messages.message("cleanup"), area: "main", component: CleanupScreen }],
	});
	collect(self, CodingRailActions, [
		{
			id: chatWorktreePlugin.id("open"),
			title: messages.message("open"),
			order: 75,
			icon: DeleteIcon,
			appliesTo: (row) => row.kind === "workspace" && row.workspaceKind === Project.name,
			run: async () => openCleanup(),
		},
	]);
	pageHold(self, CleanupOpener);
	self.contribute(Translations, [...messages.translations, ...outside.translations]);
});
