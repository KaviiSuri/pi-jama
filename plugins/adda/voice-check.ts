import type { Context } from "@earendil-works/pi-roam/v1";
import type { Post, Reply } from "./contract.ts";
import type { WindowReader } from "./message-route.ts";

export type Selection = (Post | Reply) & { revision?: number; deleted?: boolean };
// The caller binds the reader to this message's workspace and fixed Log.
// An older page can end on a neighbour when a message was removed.
export async function currentSelection(reader: WindowReader, message: Selection, c: Context) {
	if (message.deleted || !message.text.trim()) return false;
	const before = message.id + 1;
	const row: Selection | undefined =
		"root" in message
			? (await reader.thread({ root: message.root, before }, c)).at(-1)
			: (await reader.older({ before }, c)).at(-1);
	return (
		!!row &&
		!row.deleted &&
		row.id === message.id &&
		row.text === message.text &&
		(row.revision ?? 0) === (message.revision ?? 0) &&
		("root" in message ? "root" in row && row.root === message.root : !("root" in row))
	);
}
