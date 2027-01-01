import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { type AppRoute, appRoute } from "../board/contract.web.ts";
import { tasksPlugin } from "./plugin.ts";

export const TaskTab = plugin(tasksPlugin.name).sidePart<AppRoute>("board");

// An empty piece (the + menu) opens the board. Keep the overview reachable from its back button.
export const tabRoute: typeof appRoute = {
	parse: (parts) => {
		if (!parts.length) return { value: { kind: "board" }, inner: [] };
		if (parts.length === 1 && parts[0] === "~overview") return { value: { kind: "main" }, inner: [] };
		return appRoute.parse(parts);
	},
	format: (value) => (value.kind === "main" ? ["~overview"] : appRoute.format(value)),
};
export const boardLink = (value: AppRoute = { kind: "board" }) =>
	({ kind: "app", app: CodingApp, piece: ["~side", TaskTab.part, ...tabRoute.format(value)] }) as const;
