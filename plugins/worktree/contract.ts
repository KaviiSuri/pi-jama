import {
	arr,
	bool,
	int,
	lit,
	method,
	nullable,
	obj,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	type ThingId,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";

import { messages } from "./messages.ts";
import { chatWorktreePlugin } from "./plugin.ts";

/** Create an ordinary project chat, never a child of the ticket. */
export const CodingChat = chatWorktreePlugin.local("coding-chat", {
	version: 1,
	params: {},
	members: { spawn: method(obj({ project: WorkspaceId, person: PersonId, name: str(), shared: bool() }), SessionId) },
});

/** An omitted location on native spawn requests a fresh checkout of the caller's repository. */
export const HelperTree = chatWorktreePlugin.remote("helper-tree", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { make: method(obj({ name: str({ min: 1, max: 200 }), key: str({ min: 1, max: 100 }) }), nullable(str())) },
});

export const InWorktree = chatWorktreePlugin.remote("start-option", {
	version: 2,
	params: { place: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	methods: { choose: method(obj({ on: bool(), from: opt(str()) })), branches: method(obj({}), arr(str())) },
});
export const WithWorktree = chatWorktreePlugin.remote("start-with", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		plan: method(obj({ person: PersonId }), bool()),
		begin: method(
			obj({ person: PersonId, text: str({ max: 50000 }), suggestion: opt(str({ max: 80 })) }),
			union([obj({ kind: lit("go") }), obj({ kind: lit("note"), note: str() })]),
		),
	},
});

/** The cleanup page, a thing in Pi made when it is first opened. It holds nothing. */
export const CleanupPage = chatWorktreePlugin.thing("cleanup", {
	version: 1,
	input: obj({}),
	ticks: { read: { label: messages.message("cleanup"), atLeast: viewer } },
});
export const CleanupView = chatWorktreePlugin.view("cleanup");

/** One worktree Pi Roam made, as it was when it was looked at. */
export const Tree = obj({
	machine: MachineId,
	path: str(),
	/** The repository's name. */
	repo: str(),
	/** `""`: a detached commit. */
	branch: str(),
	/** What it was made for. */
	label: str(),
	/** Chats that aren't archived and work in it. */
	chats: arr(obj({ session: SessionId, name: str(), working: bool() })),
	/** In KB. */
	size: int(),
	/** When git last changed something in it, in ms. */
	usedAt: int(),
	/** What removing it would lose. Its branch and what is committed on it stay. */
	uncommitted: arr(str()),
	/** Commits on no remote and not in the main checkout's branch. */
	unpushed: arr(str()),
	/** Commits only this worktree knows: they go with it. */
	loose: arr(str()),
	/** Files git ignores that aren't the same in the main checkout. */
	ignoredFiles: arr(str()),
	/** Ignored folders, such as `node_modules`: they are made again. */
	ignoredFolders: arr(str()),
	/** A rebase or merge that isn't finished. */
	underWay: bool(),
	safe: bool(),
	/** Proof of what the person was shown. */
	seen: str(),
});
export type Tree = Static<typeof Tree>;

export const Cleanup = chatWorktreePlugin.remote("made", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		page: method(obj({}), obj({ workspace: WorkspaceId, page: str<ThingId>() })),
		look: method(
			obj({}),
			obj({
				trees: arr(Tree),
				/** Repositories that couldn't be read, and why. */
				problems: arr(str()),
				/** Chats in the archive: how many, and what they take in KB. */
				archived: obj({ count: int(), size: int() }),
			}),
		),
		/** Removes one worktree while it is as `seen` says. `lose`: the person was told what is lost, and said yes. */
		remove: method(obj({ machine: MachineId, path: str(), seen: str(), lose: bool() })),
	},
});
