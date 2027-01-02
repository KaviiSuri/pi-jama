import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";

import type { PrivateSelection } from "../adda/private-selection.ts";
// A display hint only. Identity and authority always use the original workspace.
// Scope the hint to this Log and root so it isn't a cross-channel identifier.
export async function tag(thing: ThingId, root: number, bot: WorkspaceId) {
	const input = new TextEncoder().encode(JSON.stringify([thing, root, bot]));
	const digest = await crypto.subtle.digest("SHA-256", input);
	return Array.from(new Uint8Array(digest, 0, 4), (b) => b.toString(16).padStart(2, "0")).join("");
}
export function prompt(name: string, text: string) {
	return `Answer as ${name} in this shared Adda discussion.\n${text}`;
}

export function privatePrompt(name: string, selection: PrivateSelection) {
	return `Answer as ${name} in this Adda direct message. Only these selected messages are shared:\n${JSON.stringify(
		selection.items.map((item) => item.text),
		null,
		2,
	)}`;
}
