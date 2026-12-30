// What only the plugin's own facets share: the memory as a chat's worker reaches it for its agents, and as its owner
// alone reaches it from the page.

import { arr, bool, int, method, obj, oneOf, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { memory as vaultPlugin } from "./contract.ts";
export const LINE_MAX = 400;
/** A remembered line, as it stands in its note. */
export const LineView = obj({
	/** With its end, which says who and when. */
	key: opt(str()),
	source: opt(str()),
	text: str(),
	by: oneOf("you", "file", ""),
	date: str(),
	always: bool(),
	head: str(),
});
export type LineView = Static<typeof LineView>;

/** A note. */
export const NoteView = obj({
	file: str(),
	title: str(),
	kind: oneOf("about", "project", "other"),
	folders: arr(str()),
	/** How long the part is that chats always get, and how long it may be (0: no limit). */
	used: int(),
	limit: int(),
	problem: str(),
	/** Every heading a line can go under. */
	heads: arr(str()),
	lines: arr(LineView),
});
export type NoteView = Static<typeof NoteView>;

const SideView = obj({ text: str(), date: str(), by: oneOf("you", "file", ""), where: str() });

/** Something to settle. */
export const QuestionView = obj({
	id: str(),
	title: str(),
	sides: arr(SideView),
	why: str(),
	note: str(),
	/** How the line begins that an answer replaces. */
	line: str(),
	/** Which side agents get now: 0, 1, or -1 for neither. */
	use: int(),
});
export type QuestionView = Static<typeof QuestionView>;

/** A change of a note. */
export const ChangeView = obj({
	id: str(),
	at: int(),
	undoable: bool(),
	action: str(),
	note: str(),
	by: oneOf("page", "chat", "outside"),
	before: str(),
	after: str(),
	/** For many lines at once: how many. */
	lines: int(),
});
export type ChangeView = Static<typeof ChangeView>;

/**
 * What became of a press: done, or why not. `changed`: something else stands there by now. `full`: the note would get too
 * long. `secret`: there is a password or key in it.
 */
export const Outcome = obj({
	kind: oneOf("done", "changed", "full", "secret", "failed"),
	why: str(),
	/** The change it made, for Undo; `""`: none. */
	change: str(),
});
export type Outcome = Static<typeof Outcome>;

const Text = str({ min: 1, max: LINE_MAX, pattern: "\\S" });
const File = str({ min: 1, max: 500 });
const Head = str({ max: 300 });
/** A line, by where it stands and what it says: when either changed, nothing happens to it. */
const Named = { key: str(), file: File, head: Head, text: str({ min: 1, max: 20_000 }) };

/** What is remembered, for the owner alone. */
export const OwnMemory = vaultPlugin.remote("memory", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		notes: arr(NoteView),
		questions: arr(QuestionView),
		changes: arr(ChangeView),
		/** How many wait for his answer. */
		waiting: int(),
		/** Why the notes can't be read; `""`: they can. */
		problem: str(),
	},
	methods: {
		/** Puts other words in a line's place: his, from today. */
		change: method(obj({ ...Named, to: Text, details: opt(str({ max: 16000 })) }), Outcome),
		/** Says that a line still holds, today. */
		pin: method(obj(Named), Outcome),
		confirm: method(obj(Named), Outcome),
		forget: method(obj(Named), Outcome),
		add: method(obj({ file: File, head: Head, text: Text }), Outcome),
		settle: method(
			obj({
				question: str({ min: 1, max: 100 }),
				pick: oneOf("first", "second", "both", "own"),
				text: str({ max: LINE_MAX }),
			}),
			Outcome,
		),
		undo: method(obj({ change: str({ min: 1, max: 100 }) }), Outcome),
		/** Which lines a chat of project `note` (`""`: none) would get for `text`; `why`: nobody can say now. */
		tryOut: method(obj({ text: Text, note: str({ max: 200 }) }), obj({ lines: arr(obj(Named)), why: str() })),
	},
});
