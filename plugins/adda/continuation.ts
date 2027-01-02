import { bool, int, lit, obj, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";

import { revision } from "./edit.ts";

// Public provenance stays local to a thread. Never expose the bot workspace or sponsor.
const id = int({ min: 1 });
const source = { kind: union([lit("follow"), lit("handoff")]), reply: id, name: str() };
export const Origin = obj({ ...source, handedOff: bool(), question: opt(id) });
export type Origin = Static<typeof Origin>;

// Snapshot for review only. The server compares it to committed rows and derives Origin.
const text = str({ min: 1, max: 4000 });
export const Continuation = obj({
	...source,
	original: text,
	revision: opt(revision),
	text,
	question: opt(obj({ reply: id, text, revision: opt(revision) })),
});
export type Continuation = Static<typeof Continuation>;
