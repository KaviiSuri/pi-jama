import type { ManagedRow, ThingId, ViewId, WorkspaceId } from "@earendil-works/pi-roam/v1";

// The built-in Markdown kind and its one view have the same public name.
// Never choose a view from user text, or load an optional plugin's contract.
const documentKind = "pi.markdown-documents.document";
export const documentView = documentKind as ViewId;
export type Reference = { kind: "thing"; workspace: WorkspaceId; thing: ThingId };
export function readableDocument(row: ManagedRow | undefined, target: Reference) {
	return row?.thing === target.thing &&
		row.kind === documentKind &&
		row.letIn &&
		row.available &&
		!row.hidden &&
		row.ticks.includes("read")
		? row.name
		: undefined;
}

// Native copy links (/at/w/…), resolved paths (/w/…) and Coding's session
// thing tab. Neither an external URL nor an invite is ever followed.
function reference(raw: string, origin: string, base: string | null): Reference | undefined {
	if (raw.includes("\\") || raw.includes("%") || raw.includes("#") || raw.includes("/.")) return;
	const url = URL.parse(raw, origin);
	if (!url || url.username || url.password || !["https:", "http:"].includes(url.protocol)) return;
	let path = url.pathname;
	if (base && url.href.startsWith(`${base}/`))
		path = url.pathname.slice(new URL(base).pathname.replace(/\/$/, "").length);
	else if (url.origin !== origin) return;
	const choices = [...url.searchParams];
	if (
		choices.length > 1 ||
		choices.some(
			([key, value]) =>
				!(
					(key === "view" && value === documentView) ||
					((key === "app" || key === "from") && /^[a-z][a-z0-9.-]*$/.test(value))
				),
		)
	)
		return;
	const match = /^\/(at\/)?w\/([\w-]+(?:\/[\w-]+)*?)\/(t|-\/~thing)\/([\w-]+)$/.exec(path);
	if (!match) return;
	const ids = match[2]!.split("/");
	if (
		(match[1] && ids.length !== 1) ||
		[...ids, match[4]!].some((id) => ["t", "p", "g", "settings", "-"].includes(id))
	)
		return;
	return { kind: "thing", workspace: ids.at(-1) as WorkspaceId, thing: match[4] as ThingId };
}
export function documentLinks(text: string, origin: string, base: string | null) {
	const links = new Map<string, Reference>();
	for (const match of text.matchAll(/(?:^|[\s(<])(https?:\/\/[^\s<>]+|\/(?:at\/)?w\/[^\s<>]+)/gi)) {
		const target = reference(match[1]!.replace(/[.,;:!?)]+$/, ""), origin, base);
		if (target) links.set(`${target.workspace}:${target.thing}`, target);
		// Limit live viewer holds per message. Additional links stay plain text.
		if (links.size === 3) break;
	}
	return links;
}
