import { collect, defineFacet, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckRow,
	Components,
	componentOf,
	pageHold,
	thingPage,
	useMessages,
	ViewAgendaIcon,
	ViewColumn2Icon,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailRows, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { addStartOption } from "../../lib/option-web.tsx";
import { AssignTicket, appRoute } from "../board/contract.web.ts";
import { Asks, askFor } from "./asks.tsx";
import { Assignment } from "./assignment.tsx";
import { BoardButton } from "./board-button.tsx";
import { hasBoard, ProjectBoard, SWITCHES, Task, TasksView, TaskTools, TaskView, ToBacklog } from "./contract.ts";
import { messages } from "./messages.ts";
import { TaskTab, tabRoute } from "./navigation.ts";
import { ProjectTasks } from "./overview.tsx";
import { TaskPage } from "./page.tsx";
import { tasksPlugin } from "./plugin.ts";
import { RailSource } from "./rail.tsx";
import { TaskIcon, TaskLine } from "./row.tsx";
import { BoardTab } from "./tab.tsx";
import { UpdateLines } from "./update-lines.ts";
import { Waiting } from "./waiting.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(AssignTicket, Assignment)]);
	self.contribute(SessionParts, [
		sidePart({
			token: TaskTab,
			title: messages.message("taskBoard"),
			icon: ViewColumn2Icon,
			component: BoardTab,
			route: tabRoute,
		}),
	]);
	workspacePage(self, Task, {
		title: messages.message("task"),
		icon: ViewAgendaIcon,
		fixedLine: messages.message("fixed"),
		views: [{ id: TaskView, title: messages.message("view"), component: TaskPage, route: appRoute }],
	});
	thingPage(self, ProjectBoard, {
		title: messages.message("board"),
		icon: ViewColumn2Icon,
		views: [{ id: TasksView, title: messages.message("board"), area: "main", component: ProjectTasks }],
	});
	addStartOption(
		self,
		tasksPlugin.id("backlog"),
		ToBacklog,
		() => {
			const { t } = useMessages(messages);
			return { label: t("optionBacklog"), hint: t("optionBacklogHint") };
		},
		hasBoard,
	);
	composerPart(self, { slot: "below", part: tasksPlugin.id("open-board"), component: BoardButton });
	self.contribute(CodingRailSections, [
		{ slot: "header", part: tasksPlugin.id("rail-source"), order: 99, component: RailSource },
	]);
	collect(self, CodingRailRows, [{ kind: Task.name, icon: TaskIcon, line: TaskLine }]);
	collect(self, CodingRailActions, [
		{
			id: tasksPlugin.id("become"),
			title: messages.message("becomeTask"),
			order: 70,
			icon: ViewAgendaIcon,
			appliesTo: (row) =>
				row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name && row.presence.kind === "present",
			run: async (row) => askFor({ session: sessionOf(row.workspace), name: row.name }),
		},
	]);
	pageHold(self, Asks);
	pageHold(self, Waiting);
	pageHold(self, UpdateLines);
	switchesPage(self, TaskTools, {
		title: messages.message("toolsTitle"),
		icon: ViewAgendaIcon,
		makeRow: CheckRow,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		switches: SWITCHES,
		labels: {
			save: { label: messages.message("tool_save") },
			add: { label: messages.message("tool_add") },
			list: { label: messages.message("tool_list") },
			read: { label: messages.message("tool_read") },
			edit: { label: messages.message("tool_edit") },
			comment: { label: messages.message("tool_comment") },
			subscribe: { label: messages.message("tool_subscribe") },
			claim: { label: messages.message("tool_claim") },
			close: { label: messages.message("tool_close") },
			start: { label: messages.message("tool_start") },
		},
	});
	self.contribute(Translations, messages.translations);
});
