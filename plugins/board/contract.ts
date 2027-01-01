// The board kind and everything that travels: cards, their thread and files, what people and agents may do. Data only:
// every facet imports this file.
//
// A card's `stage` drives all automation (worktrees, landing, To do, dependencies). A `status` is a column people see;
// each belongs to one stage, so columns can be added or renamed without touching what happens.

import {
	arr,
	bool,
	bytes,
	EpochMs,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	nullable,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, Location, LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { Artifact, AskInput, AskInputV1 } from "../inbox/contract.ts";
import { messages } from "./messages.ts";
import { boardPlugin } from "./plugin.ts";

// ---------------------------------------------------------------- columns

export const STAGES = ["backlog", "working", "review", "done"] as const;
export const Stage = oneOf(...STAGES);
export type Stage = Static<typeof Stage>;

/** A column. Its id never changes, its name may. */
export const Status = obj({ id: str({ min: 1, max: 60 }), name: str({ min: 1, max: 60 }), stage: Stage });
export type Status = Static<typeof Status>;

/** The column of cards that are clear and ready to start, by its id. Being in it starts nothing. */
export const SHAPED = "shaped";

/** A new board's columns: what isn't started is an idea or shaped; and the one for cards given up. */
export const FIRST_STATUSES: readonly Status[] = [
	{ id: "backlog", name: "Backlog", stage: "backlog" },
	{ id: "shaped", name: "Shaped", stage: "backlog" },
	{ id: "working", name: "Running", stage: "working" },
	{ id: "review", name: "Needs you", stage: "review" },
	{ id: "done", name: "Done", stage: "done" },
	{ id: "abandoned", name: "Abandoned", stage: "done" },
];

/**
 * The column of cards given up, by its id: every board has it, last, whatever it is called. Its cards are over, so their
 * stage is `done`, but nothing of them landed: a card that waits for one waits on.
 */
export const ABANDONED = "abandoned";

// ---------------------------------------------------------------- settings

const Commands = arr(str({ min: 1, max: 2_000 }), { max: 20 });

/** How a board works. Changed by people only. */
export const Config = obj({
	/** The branch work lands in; `""`: the repository's default. */
	base: str({ max: 200 }),
	/** Where worktrees go: relative to the repository, or a full path. */
	worktrees: str({ min: 1, max: 1_000 }),
	/** Run in a new worktree before its agent starts. */
	setup: Commands,
	/** Run on the merged result before it lands. */
	checks: Commands,
	shape: oneOf("squash", "merge", "rebase"),
	publish: oneOf("local", "push", "pr"),
	/** Whether agents may land without a person's yes. */
	agentsLand: bool(),
	archiveSessions: bool(),
	/** Nothing starts while paused. */
	paused: bool(),
});
export type Config = Static<typeof Config>;

export const FIRST_CONFIG: Config = {
	base: "",
	// Beside the repository: inside it, test runners would find them and agents read its AGENTS.md twice.
	worktrees: "../{repo}.subtasks",
	setup: [],
	checks: [],
	shape: "squash",
	publish: "pr",
	agentsLand: false,
	archiveSessions: false,
	paused: false,
};

// ---------------------------------------------------------------- cards

export const CardId = str({ min: 1, max: 60 });
export type CardId = Static<typeof CardId>;
export const FileId = str({ min: 1, max: 60 });
export type FileId = Static<typeof FileId>;

const Title = str({ min: 1, max: 200 });
const Text = str({ max: 50_000 });
const Label = str({ min: 1, max: 40 });

export const Someone = obj({ person: PersonId, name: str() });
export type Someone = Static<typeof Someone>;

/** Who did something, as the thread shows it. */
export const Author = union([
	obj({ kind: lit("person"), person: PersonId, name: str() }),
	obj({ kind: lit("agent"), session: SessionId, card: opt(CardId) }),
	obj({ kind: lit("board") }),
]);
export type Author = Static<typeof Author>;

/** Work the server does for a card, one at a time, picked up again after a restart. */
export const JOBS = ["start", "land", "pr", "cleanup", "archive"] as const;
export const Job = obj({
	kind: oneOf(...JOBS),
	step: oneOf("queued", "worktree", "setup", "session", "updating", "checking", "publishing", "waiting", "removing"),
	/** What happens to unlanded work when a card is archived. */
	work: opt(oneOf("keep", "discard")),
	since: EpochMs,
});
export type Job = Static<typeof Job>;

/** What stopped, and what a person can do about it. */
export const Problem = obj({
	/** Which job Retry runs again, or what else went wrong. */
	kind: oneOf(...JOBS, "agent", "stalled", "stopped"),
	text: str(),
});
export type Problem = Static<typeof Problem>;

/** A card as the board shows it. The description and the thread come with `card`. */
const fields = {
	id: CardId,
	/** Its number on the board: how people name it. */
	number: int({ min: 1 }),
	title: Title,
	/** The description's first words. */
	excerpt: str(),
	status: str(),
	stage: Stage,
	/** Its place in the column, ascending. */
	order: num(),
	labels: arr(Label),
	archived: bool(),
	createdAt: EpochMs,
	changedAt: EpochMs,
	responsible: nullable(Someone),
	/** Who works on it: an agent, or this person. */
	worker: union([lit("agent"), Someone]),
	blockedBy: arr(CardId),
	/** In the queue: starts by itself once nothing blocks it and the board has room for another agent. */
	autoStart: bool(),
	/** The card whose agent made this one. */
	createdFrom: nullable(CardId),

	session: nullable(SessionId),
	/** The session's state as last seen. */
	run: oneOf("none", "idle", "busy", "failed", "stopped"),
	/** Its agent asked something nobody answered. */
	asking: bool(),
	/** One line from the agent on what it is doing. */
	progress: str(),
	/** What the agent offered for review. */
	summary: str(),
	job: nullable(Job),
	problem: nullable(Problem),
	branch: str(),
	worktree: str(),
	landed: nullable(obj({ commit: str(), base: str(), at: EpochMs, note: str() })),
	pr: str(),

	/** The newest image, for the board. */
	cover: nullable(FileId),
	files: int({ min: 0 }),
	comments: int({ min: 0 }),
};
export const CardV1 = obj(fields);
const rest = opt(nullable(oneOf("paused", "evidence")));
export const CardV2 = obj({ ...fields, rest });
const cardV3 = {
	...fields,
	rest,
	/** Checklist ownership never attaches the worker's session as a board agent. */
	assignee: opt(SessionId),
	delegatedBy: opt(SessionId),
	assignmentVersion: opt(int({ min: 1 })),
	dispatchedVersion: opt(int({ min: 1 })),
};
export const CardV3 = obj(cardV3);
const latestFields = {
	...cardV3,
	assignmentOrder: opt(int({ min: 1 })),
	review: opt(nullable(obj({ id: str(), tip: str(), finishOnly: bool(), policy: str() }))),
};
export const CardV4 = obj(latestFields);
export const Card = obj({
	...latestFields,
	independent: opt(bool()),
	predecessor: opt(SessionId),
	promotion: opt(
		nullable(
			obj({
				source: SessionId,
				destination: nullable(SessionId),
				last: opt(str()),
				error: opt(str()),
			}),
		),
	),
});
export type Card = Static<typeof Card>;

/** A file on a card. `entry`: the thread entry it came with (`""`: the description's). */
export const CardFile = obj({
	id: FileId,
	name: str({ min: 1, max: 255 }),
	mime: str({ max: 200 }),
	size: int({ min: 0 }),
	entry: str(),
	at: EpochMs,
});
export type CardFile = Static<typeof CardFile>;

/** One thing said or done, oldest first in a card's thread. */
export const Entry = obj({
	id: str(),
	at: EpochMs,
	author: Author,
	/** `event`: what happened, small; `comment`: words of someone; `review`: an agent's offer. */
	kind: oneOf("comment", "event", "review"),
	text: str(),
	/** Whether it goes to the card's agent, and whether it got there. */
	delivery: oneOf("none", "pending", "sent"),
});
export type Entry = Static<typeof Entry>;

export const CardDetail = obj({ description: str(), entries: arr(Entry), files: arr(CardFile) });
export type CardDetail = Static<typeof CardDetail>;

// ---------------------------------------------------------------- files

/** The largest file, and the most bytes one call carries (the link takes 1 MiB a message). */
export const FILE_MAX = 100 * 1024 * 1024;
export const CHUNK = 768 * 1024;

/** Image types shown in place and given to agents as pictures. SVG isn't one: it can hold scripts. */
export const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// ---------------------------------------------------------------- what callers send

const Files = arr(FileId, { max: 50 });
const Blockers = arr(CardId, { max: 50 });

/** When a new card's work begins. Agents always say. */
export const Begin = oneOf("now", "when-unblocked", "backlog");
export type Begin = Static<typeof Begin>;

export const NewCard = obj({
	title: Title,
	description: opt(Text),
	labels: opt(arr(Label, { max: 20 })),
	/** Cards that must be done first: ids, or `#1` for the first card of the same call. */
	blockedBy: opt(Blockers),
	files: opt(Files),
	begin: Begin,
	/** The caller works on it themselves (people only). */
	mine: opt(bool()),
	/** It is clear and ready to start; that starts nothing. */
	shaped: opt(bool()),
});
export type NewCard = Static<typeof NewCard>;

export const CardChange = obj({
	title: opt(Title),
	description: opt(Text),
	labels: opt(arr(Label, { max: 20 })),
	blockedBy: opt(Blockers),
	autoStart: opt(bool()),
	files: opt(Files),
});
export type CardChange = Static<typeof CardChange>;

export const BoardInput = obj({
	location: opt(LocationInput),
	/** What the whole board is for: a task's spec. */
	goal: opt(str({ max: 50_000 })),
	/** Changes of the first settings. */
	config: opt(Config),
});
export type BoardInput = Static<typeof BoardInput>;

export const BoardInfo = obj({
	location: nullable(Location),
	config: Config,
	statuses: arr(Status),
	goal: str({ max: 50_000 }),
});
export type BoardInfo = Static<typeof BoardInfo>;

const one = { card: CardId };

// ---------------------------------------------------------------- the orchestrator

/** The board's one long session that plans, starts and judges its cards, and what people told it to go by. */
export const Orchestrator = obj({
	/** None until someone first writes to it. */
	session: nullable(SessionId),
	/** Who first wrote to it: the cards it makes are theirs to answer for. */
	by: nullable(Someone),
	/** People's instructions for it, as an AGENTS.md is for a repository. */
	guide: str({ max: 50_000 }),
});
export type Orchestrator = Static<typeof Orchestrator>;

/** A batch of cards worked through towards one goal. The board starts them; the orchestrator hears how each ends. */
export const Run = obj({
	id: str(),
	title: str({ min: 1, max: 200 }),
	goal: str({ max: 10_000 }),
	cards: arr(CardId),
	state: oneOf("active", "done", "stopped"),
	startedAt: EpochMs,
});
export type Run = Static<typeof Run>;

// ---------------------------------------------------------------- changes

/** How much a card changed, as last read. */
export const ChangeCount = obj({
	card: CardId,
	/** The commit its work left the base at (for landed work, the base before it). */
	from: str(),
	/** A snapshot of its worktree, or the commit it landed as. */
	to: str(),
	files: int({ min: 0 }),
	added: int({ min: 0 }),
	removed: int({ min: 0 }),
});
export type ChangeCount = Static<typeof ChangeCount>;

const RepoPath = str({ min: 1, max: 4_000 });

export const ChangedFile = obj({
	path: RepoPath,
	/** Its name before, when it moved. */
	previous: str(),
	status: oneOf("added", "changed", "deleted", "renamed"),
	added: int({ min: 0 }),
	removed: int({ min: 0 }),
	binary: bool(),
	/** Its content on each side, as git names it; `""`: it isn't there. */
	oldId: str(),
	newId: str(),
});
export type ChangedFile = Static<typeof ChangedFile>;

export const Diff = obj({
	from: str(),
	to: str(),
	landed: bool(),
	files: arr(ChangedFile),
	/** Files beyond those listed. */
	more: int({ min: 0 }),
});
export type Diff = Static<typeof Diff>;

export const FileTexts = obj({
	path: RepoPath,
	oldText: str(),
	newText: str(),
	hidden: oneOf("no", "binary", "large"),
});
export type FileTexts = Static<typeof FileTexts>;

const NoteId = str({ min: 1, max: 60 });
const noteAt = {
	path: RepoPath,
	side: oneOf("old", "new"),
	line: int({ min: 1 }),
	endLine: int({ min: 1 }),
};
const NoteText = str({ min: 1, max: 8_000 });

/** A comment on lines of a card's changes. */
export const Note = obj({
	id: NoteId,
	card: CardId,
	...noteAt,
	/** The lines' text: finds them again when they moved. */
	quote: str({ max: 20_000 }),
	text: NoteText,
	author: Author,
	at: EpochMs,
	/** Whether it went to the card's agent; until then only its author sees a person's. */
	sent: bool(),
});
export type Note = Static<typeof Note>;

/**
 * What a card has beside itself (this lab's addition): who looks at it first, the model its agent gets, and its pull
 * request's state. A card of an active run is its orchestrator's to judge until it is `handed` to people.
 */
const deskV1 = {
	card: CardId,
	/** The orchestrator, or the board in its place, passed what the card asks now on to people. */
	handed: bool(),
	/** What people are told with it. */
	note: str({ max: 8_000 }),
	/** Legacy counter required by existing desks. Leave it unchanged. */
	nudges: int({ min: 0 }),
	/** The model and thinking its agent starts with; `""`: the project's. */
	model: str({ max: 200 }),
	thinking: str({ max: 40 }),
	checks: oneOf("none", "pending", "passing", "failing"),
	verdict: oneOf("none", "required", "approved", "changes"),
	/** How often in a row its agent's run failed, and when the board tries again by itself (0: not). */
	tries: opt(int({ min: 0 })),
	retryAt: opt(int({ min: 0 })),
	/** A pause of the board stopped its agent: resuming sets it going again. */
	held: opt(bool()),
	/** What the agent offers, in a line each: what changed, and what its tests said. */
	changed: opt(str({ max: 160 })),
	tests: opt(str({ max: 120 })),
	/** What its agent asks and nobody answered yet. */
	ask: opt(nullable(AskInputV1)),
	/** Its session while it hasn't started: it shows in the sidebar from the beginning. */
	seat: opt(nullable(SessionId)),
	/** The name its session has. */
	named: opt(str({ max: 200 })),
	/** Whether its pull request shows what it offers now; and how often red checks sent it back without a person. */
	offered: opt(bool()),
	redone: opt(int({ min: 0 })),
	/** Of a chat that takes its whole task on: whether its uncommitted changes come along to its worktree. */
	carry: opt(oneOf("ask", "take", "leave")),
	/** Of the lead's desk, when it was a chat (`seat`): whether a person started the task, or wants it to go without that chat's unsaved work. */
	begun: opt(bool()),
	left: opt(bool()),
	/** How many requests it raised so far, and what the open one is about. */
	asks: opt(int({ min: 0 })),
	about: opt(str({ max: 400 })),
};
export const DeskV1 = obj(deskV1);
const deskV2 = { ...deskV1, ask: opt(nullable(AskInput)), offeredReview: opt(str()) };
export const DeskV2 = obj(deskV2);
// about is a serialized request identity. It must retain the whole value, not a display excerpt.
export const DeskV3 = obj({ ...deskV2, about: opt(str()) });
export const Desk = obj({ ...deskV2, about: opt(str()), offeredBase: opt(str()) });
export type Desk = Static<typeof Desk>;
export const NO_DESK = {
	handed: false,
	note: "",
	nudges: 0,
	model: "",
	thinking: "",
	checks: "none",
	verdict: "none",
} as const satisfies Omit<Desk, "card">;

/** How many agents of a board work at once, unless people set another number. */
export const AT_ONCE = 3;
export const AT_ONCE_MAX = 50;

/** How many agents work at once over all boards of the Pi together, unless people set another number. */
export const AT_ONCE_ALL = 6;

/** Version 1 of `BoardKind`, as 0.1.0 shipped it: never changed, stores and holders of it exist. */
const BoardKindV1 = boardPlugin.thing("board", {
	version: 1,
	make: { atLeast: editor },
	state: { info: BoardInfo, cards: arr(CardV1) },
	methods: {
		card: method(obj(one), CardDetail),
		readFile: method(obj({ file: FileId, offset: int({ min: 0 }) }), obj({ info: CardFile, data: bytes() })),

		create: method(obj({ cards: arr(NewCard, { min: 1, max: 50 }) }), arr(CardId)),
		change: method(obj({ ...one, change: CardChange })),
		/** Puts a card in a column between two others (`""`: at the end). Another stage does what that stage means. */
		move: method(obj({ ...one, status: str(), before: str() })),
		start: method(obj(one)),
		comment: method(obj({ ...one, text: Text, files: opt(Files), toAgent: bool() })),
		/** Back to the agent with what to change. */
		requestChanges: method(obj({ ...one, text: Text, files: opt(Files) })),
		again: method(obj(one)),
		stop: method(obj(one)),
		/** A file in pieces: `file` left out starts one, `done` ends it. Answers its id. */
		upload: method(
			obj({
				file: opt(FileId),
				name: str({ min: 1, max: 255 }),
				mime: str({ max: 200 }),
				offset: int({ min: 0 }),
				data: bytes({ max: CHUNK }),
				done: bool(),
			}),
			FileId,
		),

		land: method(obj(one)),
		archive: method(obj({ ...one, archived: bool(), work: opt(oneOf("keep", "discard")) })),
		setResponsible: method(obj({ ...one, mine: bool() })),
		configure: method(
			obj({ config: opt(Config), location: opt(LocationInput), statuses: opt(arr(Status, { min: 4, max: 30 })) }),
		),

		progress: method(obj({ ...one, text: str({ max: 200 }) })),
		/** Whether the card may be offered now; throws why not. */
		checkReady: method(obj(one)),
		ready: method(
			obj({
				...one,
				changed: str({ min: 1, max: 160 }),
				tests: str({ min: 1, max: 120 }),
				summary: Text,
				files: opt(Files),
			}),
		),
		block: method(obj({ ...one, on: Blockers })),
		finish: method(obj({ ...one, summary: Text })),
		agentLand: method(obj({ ...one, summary: Text })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["info", "cards", "card", "readFile"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "create", "change", "move", "start", "comment", "requestChanges", "again", "stop", "upload"],
			atLeast: participant,
		},
		manage: {
			label: messages.message("tickLand"),
			for: "people",
			gives: ["read", "land", "archive", "setResponsible"],
			atLeast: editor,
		},
		settings: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["read", "configure"],
			atLeast: editor,
		},
		work: {
			label: messages.message("tickWork"),
			for: "agents",
			gives: ["read", "progress", "checkReady", "ready", "block", "finish", "agentLand"],
			atLeast: participant,
		},
	},
	input: BoardInput,
});

/** Version 2, as 0.2.0 shipped it: limits how many of a board's agents work at once. Never changed. */
const BoardKindV2 = BoardKindV1.evolve((e) =>
	e
		.addState("atOnce", int({ min: 1, max: AT_ONCE_MAX }))
		.addMethod("setAtOnce", obj({ atOnce: int({ min: 1, max: AT_ONCE_MAX }) }), nul())
		.changeTick("read", { gives: ["info", "cards", "card", "readFile", "atOnce"] })
		.changeTick("settings", { gives: ["read", "configure", "setAtOnce"] }),
);

/** Version 3, as 0.3.0 shipped it: an orchestrator and its runs. Never changed. */
const BoardKindV3 = BoardKindV2.evolve((e) =>
	e
		.addState("orchestrator", Orchestrator)
		/** Active runs, and the last few that ended. */
		.addState("runs", arr(Run))
		/** A person's words for the orchestrator; its session is made with the first. `id`: a retry says it once. */
		.addMethod("tell", obj({ id: str({ min: 1, max: 60 }), text: Text, files: opt(Files) }), nul())
		.addMethod("setGuide", obj({ guide: str({ max: 50_000 }) }), nul())
		.addMethod("stopRun", obj({ run: str() }), nul())
		// The orchestrator's own.
		.addMethod(
			"startRun",
			obj({
				title: str({ min: 1, max: 200 }),
				goal: str({ max: 10_000 }),
				cards: arr(CardId, { min: 1, max: 500 }),
			}),
			str(),
		)
		.addMethod("answer", obj({ card: CardId, text: Text }), nul())
		.addMethod("landFor", obj({ card: CardId }), nul())
		.changeTick("read", { gives: ["info", "cards", "card", "readFile", "atOnce", "orchestrator", "runs"] })
		.changeTick("write", {
			gives: [
				"read",
				"create",
				"change",
				"move",
				"start",
				"comment",
				"requestChanges",
				"again",
				"stop",
				"upload",
				"tell",
				"stopRun",
			],
		})
		.changeTick("settings", { gives: ["read", "configure", "setAtOnce", "setGuide"] })
		.changeTick("work", {
			gives: [
				"read",
				"progress",
				"checkReady",
				"ready",
				"block",
				"finish",
				"agentLand",
				"startRun",
				"answer",
				"landFor",
			],
		}),
);

/** Version 4, as 0.6.0 shipped it: shows what cards changed. Never changed. */
const BoardKindV4 = BoardKindV3.evolve((e) =>
	e
		.addState("changes", arr(ChangeCount))
		/** Comments on lines the caller may see: sent ones, agents', and their own. */
		.addState("notes", arr(Note))
		/** What a card changed: its worktree as it is now, or what landed. */
		.addMethod("diff", obj(one), Diff)
		/** The texts of `paths` of a diff read before; as many as fit, `rest` to ask for next. */
		.addMethod(
			"diffFiles",
			obj({ ...one, from: str(), to: str(), paths: arr(RepoPath, { min: 1, max: 500 }) }),
			obj({ files: arr(FileTexts), rest: arr(RepoPath) }),
		)
		/** Writes a comment, or changes the caller's own unsent one. An agent leaves out `quote`. */
		.addMethod(
			"note",
			obj({ ...one, id: NoteId, ...noteAt, quote: opt(str({ max: 20_000 })), text: NoteText }),
			nul(),
		)
		.addMethod("removeNote", obj({ ...one, id: NoteId }), nul())
		.changeTick("read", {
			gives: [
				"info",
				"cards",
				"card",
				"readFile",
				"atOnce",
				"orchestrator",
				"runs",
				"changes",
				"notes",
				"diff",
				"diffFiles",
			],
		})
		.changeTick("write", {
			gives: [
				"read",
				"create",
				"change",
				"move",
				"start",
				"comment",
				"requestChanges",
				"again",
				"stop",
				"upload",
				"tell",
				"stopRun",
				"note",
				"removeNote",
			],
		}),
);

/** A board: one per workspace, held by every session below it. Version 5 is this lab's: see `Desk`. */
const BoardKindV5 = BoardKindV4.evolve((e) =>
	e
		.addState("desks", arr(DeskV1))
		/** How many agents work at once over all boards of the Pi. */
		.addState("atOnceAll", int({ min: 1, max: AT_ONCE_MAX }))
		.addMethod("setAtOnceAll", obj({ atOnce: int({ min: 1, max: AT_ONCE_MAX }) }), nul())
		.addMethod("setGoal", obj({ goal: str({ max: 50_000 }) }), nul())
		/** The chat the task grew from: it leads once there are subtasks, or takes the task on by itself. */
		.addMethod("setChat", obj({ session: SessionId }), nul())
		/** Starts the task with its lead, the chat or a new session: `text` is what it is told. */
		.addMethod("begin", obj({ id: str({ min: 1, max: 60 }), text: Text }), nul())
		/** Starts the task with its chat alone, as its one subtask. */
		.addMethod("adopt", obj({ title: Title, description: Text }), CardId)
		/** A card's agent asks: its lead first, people where it has none or the lead passes it on. */
		.addMethod("ask", obj({ card: CardId, ask: AskInputV1 }), nul())
		/** The orchestrator's: passes a card it judged on to people. The board then asks them. */
		.addMethod("handOver", obj({ card: CardId, note: str({ max: 8_000 }) }), nul())
		.addMethod("setModel", obj({ card: CardId, model: str({ max: 200 }), thinking: str({ max: 40 }) }), nul())
		.changeTick("read", {
			gives: [
				"info",
				"cards",
				"card",
				"readFile",
				"atOnce",
				"orchestrator",
				"runs",
				"changes",
				"notes",
				"diff",
				"diffFiles",
				"desks",
				"atOnceAll",
			],
		})
		.changeTick("write", {
			gives: [
				"read",
				"create",
				"change",
				"move",
				"start",
				"comment",
				"requestChanges",
				"again",
				"stop",
				"upload",
				"tell",
				"stopRun",
				"note",
				"removeNote",
				"setModel",
				"begin",
				"adopt",
			],
		})
		.changeTick("settings", {
			gives: ["read", "configure", "setAtOnce", "setGuide", "setAtOnceAll", "setGoal", "setChat"],
		})
		.changeTick("work", {
			gives: [
				"read",
				"progress",
				"checkReady",
				"ready",
				"block",
				"finish",
				"agentLand",
				"startRun",
				"answer",
				"landFor",
				"handOver",
				"ask",
			],
		}),
);
const BoardKindV6 = BoardKindV5.evolve((e) =>
	e
		.state("cards", arr(CardV2))
		.addMethod(
			"waitFor",
			obj({ ...one, reason: oneOf("paused", "evidence"), text: str({ min: 1, max: 180 }) }),
			nul(),
		)
		.changeTick("work", {
			gives: [
				"read",
				"progress",
				"checkReady",
				"ready",
				"block",
				"finish",
				"agentLand",
				"startRun",
				"answer",
				"landFor",
				"handOver",
				"ask",
				"waitFor",
			],
		}),
);
const BoardKindV7 = BoardKindV6.evolve((e) =>
	e
		.state("cards", arr(CardV3))
		.addMethod(
			"checklist",
			obj({
				...one,
				session: SessionId,
				version: int({ min: 0 }),
				action: union([
					obj({ kind: lit("claim"), assignee: SessionId }),
					obj({ kind: lit("close"), comment: opt(Text) }),
				]),
			}),
			nul(),
		)
		.changeTick("manage", { gives: ["read", "land", "archive", "setResponsible", "checklist"] }),
);
const BoardKindV8 = BoardKindV7.evolve((e) =>
	e
		.addMethod(
			"followUp",
			obj({ ...one, title: Title, description: Text, worktree: str({ min: 1 }), branch: str({ min: 1 }) }),
			CardId,
		)
		.changeTick("work", {
			gives: [
				"read",
				"progress",
				"checkReady",
				"ready",
				"block",
				"finish",
				"agentLand",
				"startRun",
				"answer",
				"landFor",
				"handOver",
				"ask",
				"waitFor",
				"followUp",
			],
		}),
);
const approval = { ...one, review: opt(str()) };
const BoardKindV9 = BoardKindV8.evolve((e) =>
	e
		.state("cards", arr(CardV4))
		.state("desks", arr(DeskV2))
		.args("ask", obj({ card: CardId, ask: AskInput }))
		.args("land", obj(approval))
		.args("landFor", obj(approval))
		.args("move", obj({ ...approval, status: str(), before: str() })),
);
const BoardKindV10 = BoardKindV9.evolve((e) => e.state("desks", arr(DeskV3)));
const BoardKindV11 = BoardKindV10.evolve((e) => e.state("desks", arr(Desk)));
const report = { ...one, conversation: opt(ConversationKey) };
export const BoardKind = BoardKindV11.evolve((e) =>
	e
		.state("cards", arr(Card))
		.args("start", obj({ ...one, independent: opt(bool()) }))
		.args("progress", obj({ ...report, text: str({ max: 200 }) }))
		.args("checkReady", obj(report))
		.args(
			"ready",
			obj({
				...report,
				changed: str({ min: 1, max: 160 }),
				tests: str({ min: 1, max: 120 }),
				summary: Text,
				files: opt(Files),
			}),
		)
		.args("finish", obj({ ...report, summary: Text }))
		.args("block", obj({ ...report, on: Blockers }))
		.args("agentLand", obj({ ...report, summary: Text }))
		.args("ask", obj({ ...report, ask: AskInput }))
		.args("waitFor", obj({ ...report, reason: oneOf("paused", "evidence"), text: str({ min: 1, max: 180 }) }))
		.args(
			"followUp",
			obj({ ...report, title: Title, description: Text, worktree: str({ min: 1 }), branch: str({ min: 1 }) }),
		)
		.addMethod("promote", obj({ ...one, source: SessionId }), nul())
		.changeTick("manage", { gives: ["read", "land", "archive", "setResponsible", "checklist", "promote"] }),
);
export type BoardId = IdOf<typeof BoardKind>;
export const BoardId = str<BoardId>();

/** Requests are the board's own: it raises them in the card's session and takes them back once they are settled otherwise. */
const asked = {
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
} as const;
const Line = str({ min: 1, max: 200 });
/** A line shown as it is, not as Markdown. */
const plain = (text: string) => text.replaceAll("`", "");

/** Offered work: a person lands it or says what to change. `more` is folded. */
const reviewInput = obj({
	board: BoardId,
	card: CardId,
	place: WorkspaceId,
	title: Title,
	changed: Line,
	tests: str({ max: 200 }),
	/** Its pull request, and what the checks there say; `""`, `none`: it has none. */
	pr: str({ max: 400 }),
	revision: opt(obj({ head: str(), base: str(), branch: str() })),
	checks: oneOf("none", "pending", "passing", "failing"),
	/** What the lead says of it, in a line; or why it comes unchecked. */
	lead: str({ max: 200 }),
	more: str({ max: 30_000 }),
});
const reviewAnswer = union([obj({ land: lit(true) }), obj({ land: lit(false), text: Text })]);
export const Review = boardPlugin.request("review", {
	...asked,
	version: 2,
	input: reviewInput,
	answer: reviewAnswer,
	migrate: { input: (old) => old as Static<typeof reviewInput>, answer: (old) => old as Static<typeof reviewAnswer> },
	title: messages.message("reviewTitle"),
	// Its session, named like the card, shows with it everywhere.
	describe: ({ changed }) => plain(changed),
});

/** Anything else a card or its lead needs a person for: a question passed on, a failure retries didn't help. */
const troubleInput = obj({
	board: BoardId,
	/** `""`: the lead's own. */
	card: str({ max: 60 }),
	place: WorkspaceId,
	title: str({ min: 1, max: 200 }),
	line: Line,
	artifact: opt(Artifact),
	options: arr(str({ min: 1, max: 60 }), { max: 4 }),
	recommended: nullable(int({ min: 0 })),
	because: str({ max: 200 }),
	more: str({ max: 30_000 }),
	/** Whether trying again makes sense, and whether words reach an agent. */
	again: bool(),
	words: bool(),
});
const troubleAnswer = union([
	obj({ again: lit(true) }),
	obj({ again: lit(false), text: str({ min: 1, max: 20_000 }) }),
]);
export const Trouble = boardPlugin.request("trouble", {
	...asked,
	version: 2,
	input: troubleInput,
	answer: troubleAnswer,
	migrate: {
		input: (old) => old as Static<typeof troubleInput>,
		answer: (old) => old as Static<typeof troubleAnswer>,
	},
	title: messages.message("troubleTitle"),
	describe: ({ line }) => plain(line),
});
