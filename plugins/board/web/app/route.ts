// The addresses below a task's page.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";
import type { CardId } from "../../contract.ts";

export type AppRoute =
	/** The page's own: what the task is and where it stands. */
	| { readonly kind: "main" }
	| { readonly kind: "board" }
	| { readonly kind: "card"; readonly card: CardId }
	| { readonly kind: "changes"; readonly card: CardId }
	| { readonly kind: "settings" };

export const MAIN: AppRoute = { kind: "main" };
export const BOARD: AppRoute = { kind: "board" };

export const appRoute: RouteShape<AppRoute> = {
	parse: (segments) => {
		const [first, second] = segments;
		if (first === undefined) return { value: MAIN, inner: [] };
		if (first === "~card" && second !== undefined && segments.length === 2)
			return { value: { kind: "card", card: second }, inner: [] };
		if (first === "~changes" && second !== undefined && segments.length === 2)
			return { value: { kind: "changes", card: second }, inner: [] };
		if (first === "~board" && segments.length === 1) return { value: BOARD, inner: [] };
		if (first === "~setup" && segments.length === 1) return { value: { kind: "settings" }, inner: [] };
		return undefined;
	},
	format: (value) => {
		switch (value.kind) {
			case "main":
				return [];
			case "board":
				return ["~board"];
			case "card":
				return ["~card", value.card];
			case "changes":
				return ["~changes", value.card];
			case "settings":
				return ["~setup"];
		}
	},
};
