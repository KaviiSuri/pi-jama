// The tokens on the page, and in this browser for the next page's first paint (a preference answers only once the page
// is connected). Pi's CSP takes no inline style sheet; custom properties set by script are fine.
import { lookPlugin } from "./plugin.ts";
import type { TokenMap } from "./tokens.ts";

const KEY = lookPlugin.id("remembered");
export type Look = { readonly tokens: TokenMap; readonly haze: boolean };

let worn: readonly string[] = [];

export function wear({ tokens, haze }: Look): void {
	const root = document.documentElement;
	// What the head's script put on goes too: it wears the same names.
	for (const name of worn.length > 0 ? worn : remembered()) root.style.removeProperty(name);
	for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
	worn = Object.keys(tokens);
	root.toggleAttribute("data-look-haze", haze);
	try {
		localStorage.setItem(KEY, JSON.stringify({ tokens, haze }));
	} catch {
		// Storage is full or refused: the next page paints Pi's own colours first, no more.
	}
}

function remembered(): string[] {
	try {
		return Object.keys((JSON.parse(localStorage.getItem(KEY) ?? "null") as Look | null)?.tokens ?? {});
	} catch {
		return [];
	}
}

/** Runs in the page's head, before the first paint. */
export const HEAD = `(() => { try {
	const look = JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}) ?? "null");
	if (look === null || typeof look !== "object") return;
	const root = document.documentElement;
	for (const [name, value] of Object.entries(look.tokens ?? {}))
		if (name.startsWith("--") && typeof value === "string") root.style.setProperty(name, value);
	if (look.haze === true) root.setAttribute("data-look-haze", "");
} catch {} })();`;
