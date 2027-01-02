// A task: a place below its project. It comes with a board, which holds its goal, its lead, its
// subtasks and its limits, so nothing of one task is shared with another. What an issue tracker has beside that, its
// labels, comments and whether it is closed, is this plugin's.
import {
	arr,
	bool,
	described,
	EpochMs,
	int,
	lit,
	method,
	nullable,
	obj,
	opt,
	Pi,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	type ThingId,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ConversationKey, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { startOption, startWith } from "../../lib/option.ts";
import { messages } from "./messages.ts";
import { tasksPlugin } from "./plugin.ts";

const Name = str({ min: 1, max: 120 });
const Text = str({ max: 50_000 });
const Labels = arr(str({ min: 1, max: 40 }), { max: 20 });

export const TaskInput = obj({
	/** What should change, in Markdown. */
	spec: opt(Text),
	labels: opt(Labels),
	/** Clear, and ready to start. */
	shaped: opt(bool()),
});
export type TaskInput = Static<typeof TaskInput>;

export const Task = tasksPlugin.workspace("task", {
	leaf: false,
	// No make of its own: people start in the composer, and a chat becomes a task.
	input: TaskInput,
	showsThings: true,
});

export const TaskView = tasksPlugin.view("overview");
/** A project's tasks by where they stand. */
export const TasksView = tasksPlugin.view("tasks");

export const Comment = obj({ by: str(), at: EpochMs, text: Text });
export type Comment = Static<typeof Comment>;
export const Tracked = obj({
	labels: Labels,
	closed: bool(),
	comments: arr(Comment),
	/** The goal is clear and it is ready to start; that starts nothing. */
	shaped: bool(),
	/** The tasks of the same project that come first. */
	after: arr(WorkspaceId, { max: 50 }),
	/** It was told to start and does so by itself, once those are done. */
	told: bool(),
});
export type Tracked = Static<typeof Tracked>;

/** What a task has beside its board. */
export const TaskNotes = tasksPlugin.remote("task-notes", {
	version: 2,
	params: { task: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { tracked: Tracked },
	methods: {
		comment: method(obj({ text: str({ min: 1, max: 50_000 }) })),
		assign: method(obj({ subtask: int({ min: 1 }), existing: opt(SessionId), shared: opt(bool()) }), SessionId),
		/** Starts a task nobody works on yet; answers the chat to open, or `null` while it waits for other tasks. */
		start: method(obj({}), obj({ session: nullable(SessionId) })),
		/** By hand. `told: false`: it doesn't start by itself any more. */
		set: method(obj({ shaped: opt(bool()), after: opt(arr(WorkspaceId, { max: 50 })), told: opt(lit(false)) })),
	},
});

/** “Save to Backlog” beside the start composer: the new chat is kept as a task nobody started. */
export const ToBacklog = startOption(tasksPlugin);
export const KeepAsTask = startWith(tasksPlugin);

/** Whether chats are started right in a place of this kind, so that it has a board: Global and each project. */
export const hasBoard = (kind: string): boolean => kind === Pi.name || kind === Project.name;

/**
 * The board of a project or of Global, as a thing there: the coding app draws one page per place, a project's being its
 * composer, and things' pages beside its sidebar. It holds nothing; each place gets one by itself (`boards.ts`).
 */
export const ProjectBoard = tasksPlugin.thing("project-board", {
	version: 1,
	input: obj({}),
	ticks: { read: { label: messages.message("board"), atLeast: viewer } },
});

/** A project's lead: one chat that looks after its tasks and does none of their work. */
export const ProjectLead = tasksPlugin.remote("project-lead", {
	version: 2,
	params: { project: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	/** Its chat, `null` before it was first opened. */
	state: { chat: nullable(SessionId) },
	methods: {
		/** Its chat, made the first time. */
		open: method(obj({}), obj({ session: SessionId })),
		/** The project's board, made the first time. */
		board: method(obj({}), obj({ board: str<ThingId>() })),
	},
});

// ---------------------------------------------------------------- what a session may do about tasks

const TaskRef = opt(
	described(str({ min: 1, max: 200 }), "The task's id or its name; left out: the one this chat is in."),
);
const WaitsFor = described(
	arr(str({ min: 1, max: 200 }), { max: 50 }),
	"Other tasks of the project that must be done first, by name or id: all of them from now on.",
);
const SubtaskRef = described(int({ min: 1 }), "A subtask's number.");

export const NewSubtask = obj({
	title: described(str({ min: 1, max: 60 }), "A name of two to five words; the rest goes into the body."),
	body: described(str({ min: 1, max: 50_000 }), "Everything whoever works on it needs: they read nothing else."),
	labels: opt(Labels),
	blockedBy: opt(described(arr(int({ min: 1 }), { max: 50 }), "Numbers of subtasks that come first.")),
	after: opt(described(arr(int({ min: 1 }), { max: 50 }), "The same for subtasks of this very call, counted from 1.")),
	shaped: opt(described(bool(), "Whether it is clear and ready to start (the default); `false`: only an idea.")),
});

/** `next`: what to do from here, said where it is read: right after writing the task down. */
export const SAVED = obj({ task: WorkspaceId, link: str(), next: str() });

export const SAVE = {
	name: opt(described(Name, "A few words that name the change; needed for a new task.")),
	spec: opt(
		described(str({ min: 1, max: 50_000 }), "The whole spec, in Markdown. It takes the place of the one before."),
	),
	labels: opt(Labels),
	shaped: opt(described(bool(), "Ready to start. A task with a `spec` is, unless you say `false`: only an idea.")),
	waitsFor: opt(WaitsFor),
	separate: opt(
		described(
			bool(),
			"File independent work on the parent board without attaching this chat. Starting it creates another session.",
		),
	),
};
export const ADD = { task: TaskRef, name: opt(Name), subtasks: arr(NewSubtask, { min: 1, max: 50 }) };
export const ADDED = obj({ task: WorkspaceId, link: str(), numbers: arr(int()), next: str() });
export const LIST = { label: opt(str({ min: 1, max: 40 })), closed: opt(described(bool(), "Closed ones too.")) };
const Assignment = { assignee: opt(SessionId), version: opt(int({ min: 0 })), active: opt(bool()) };
const Listed = obj({
	...Assignment,
	number: int(),
	title: str(),
	labels: Labels,
	state: str(),
	blockedBy: arr(int()),
	claimed: bool(),
	/** Open, not claimed, not begun, and nothing it waits for is open. */
	ready: bool(),
	comments: int(),
	link: str(),
});
export const LISTED = obj({
	tasks: arr(
		obj({
			task: WorkspaceId,
			name: str(),
			link: str(),
			labels: Labels,
			closed: bool(),
			/** Where it is on the project's board. */
			column: str(),
			started: bool(),
			paused: bool(),
			/** Unfinished tasks it waits for, by name; `startsItself`: it was told to start and does once they are done. */
			waitsFor: arr(str()),
			startsItself: bool(),
			comments: int(),
			/** When a person last wrote on it (0: never), and when anyone did. */
			personWroteAt: int(),
			wroteAt: int(),
			subtasks: arr(Listed),
		}),
	),
});
export const READ = { task: TaskRef, subtask: opt(SubtaskRef) };
export const PAGE = obj({
	...Assignment,
	name: str(),
	body: str(),
	labels: Labels,
	closed: bool(),
	comments: arr(Comment),
	link: str(),
});
export const EDIT = {
	task: TaskRef,
	subtask: opt(SubtaskRef),
	name: opt(Name),
	body: opt(str({ min: 1, max: 50_000 })),
	labels: opt(described(Labels, "All its labels from now on.")),
	blockedBy: opt(
		described(arr(int({ min: 1 }), { max: 50 }), "A subtask: all the subtasks it waits for from now on."),
	),
	waitsFor: opt(WaitsFor),
	shaped: opt(described(bool(), "Ready to start, or back to being an idea.")),
};
export const COMMENT = { task: TaskRef, subtask: opt(SubtaskRef), text: str({ min: 1, max: 50_000 }) };
export const SUBSCRIBE = { ...READ, enabled: opt(bool()) };
export const SNAPSHOT = obj({ text: str() });
const Revisions = arr(obj({ key: str(), version: str() }));
const Version = opt(
	described(int({ min: 0 }), "Current assignment version from claim, read or list. Required after reassignment."),
);
export const CLAIM = {
	task: TaskRef,
	subtask: SubtaskRef,
	assignee: opt(
		described(
			SessionId,
			"Session id in this project or the name of a live helper in this chat. Supply version to transfer.",
		),
	),
	version: Version,
};
export const CLAIM_RESULT = obj({ assignee: SessionId, version: int({ min: 1 }) });
export const CLOSE = {
	version: Version,
	task: TaskRef,
	subtask: opt(SubtaskRef),
	comment: opt(str({ min: 1, max: 50_000 })),
};
export const START = {
	task: TaskRef,
	split: opt(
		described(
			bool(),
			"Delegate execution under the task’s original chat. Leave false for one agent working through any number of tickets.",
		),
	),
};

/** `waitsFor`: it starts by itself once these tasks are done. */
const started = { waitsFor: arr(str()), session: nullable(SessionId), existing: bool() };
export const STARTED = obj(started);
/** `alone`: the requesting chat gets the isolated assignment. */
const Begun = obj({ ...started, alone: bool() });

/** Acts for the session's agents, or for a person in it, on the tasks of its project. */
export const SessionTasks = tasksPlugin.remote("session-tasks", {
	version: 4,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Makes a task of the session itself: it moves into it, and stays the chat it is. */
		become: method(obj({ name: str({ min: 1, max: 200 }) }), obj({ task: WorkspaceId })),
		save: method(obj(SAVE), SAVED),
		add: method(obj({ ...ADD, conversation: opt(ConversationKey) }), ADDED),
		list: method(obj(LIST), LISTED),
		read: method(obj(READ), PAGE),
		edit: method(obj(EDIT)),
		comment: method(obj(COMMENT)),
		subscribe: method(obj({ ...SUBSCRIBE, conversation: opt(ConversationKey) }), SNAPSHOT),
		seen: method(obj({ updates: Revisions })),
		claim: method(obj({ ...CLAIM, conversation: opt(ConversationKey) }), CLAIM_RESULT),
		close: method(obj({ ...CLOSE, conversation: opt(ConversationKey) })),
		start: method(obj({ ...START, conversation: opt(ConversationKey) }), Begun),
		/** Current project lead brief and unread task changes, without starting a turn. */
		brief: method(obj({}), obj({ text: str(), updates: opt(Revisions) })),
	},
});

export const SWITCHES = [
	"save",
	"add",
	"list",
	"read",
	"edit",
	"comment",
	"subscribe",
	"claim",
	"close",
	"start",
] as const;
export const TaskTools = tasksPlugin.thing("tools", { ...toolSwitches(SWITCHES, "Task tools"), version: 2 });

export const Updates = tasksPlugin.remote("updates", {
	version: 2,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		deliver: method(
			obj({ conversation: opt(ConversationKey), id: str(), task: WorkspaceId, name: str(), text: str() }),
		),
	},
});
