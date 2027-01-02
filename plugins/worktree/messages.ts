import { chatWorktreePlugin } from "./plugin.ts";

const size = (kb: number) =>
	kb < 1024 ? `${kb} KB` : kb < 1024 * 1024 ? `${Math.round(kb / 1024)} MB` : `${(kb / 1024 / 1024).toFixed(1)} GB`;

export const messages = chatWorktreePlugin.messages({
	en: {
		label: "Worktree",
		from: "Worktree from",
		checkout: "Work in current checkout",
		local: "local",
		detached: "Detached HEAD",
		cleanup: "Clean up",
		open: "Clean up worktrees…",
		intro: "Worktrees that Pi Roam made for chats and subtasks. Nothing here is ever removed by itself, and a branch always stays.",
		none: "No worktrees left.",
		looking: "Looking…",
		again: "Look again",
		size,
		safe: "Safe to remove",
		allSafe: (count: number, kb: number) => `Clean up everything safe (${count}, ${size(kb)})`,
		one: "Clean up",
		noAgent: "No chat uses it",
		usedBy: (names: string) => `Used by ${names}`,
		working: "An agent is working in it",
		inUse: "a chat still needs it",
		used: (days: number) => (days === 0 ? "Used today" : days === 1 ? "Used yesterday" : `Used ${days} days ago`),
		uncommitted: (count: number) => `${count} uncommitted`,
		unpushed: (count: number) => (count === 1 ? "1 commit not pushed" : `${count} commits not pushed`),
		loose: (count: number) => (count === 1 ? "1 commit on no branch" : `${count} commits on no branch`),
		ignoredFiles: (count: number) =>
			count === 1 ? "1 ignored file of its own" : `${count} ignored files of its own`,
		underWay: "a rebase or merge isn't finished",
		archived: (count: number, kb: number) =>
			`${count === 1 ? "1 archived chat takes" : `${count} archived chats take`} ${size(kb)}. Those files are the chats themselves, so nothing here removes them: delete a chat you no longer want from Archive in the sidebar.`,
		askTitle: (name: string) => `Remove the worktree of “${name}”?`,
		askSafe: "Nothing is lost: everything in it is committed and pushed, or in the main branch.",
		askLose: "This is lost for good:",
		askKept: (branch: string) => `The branch ${branch} and its commits stay on this computer, but nowhere else.`,
		askChats: (names: string) => `${names} can't go on working there.`,
		askFolders: (names: string) => `These go too, and are made again when needed: ${names}`,
		askAll: (count: number) => `Remove ${count} worktrees?`,
		remove: "Remove",
		loseAll: "Remove and lose this",
		errorChanged: "It has changed since you looked. Look again.",
		errorWorking: "An agent is working in it.",
		errorNotSafe: "It isn't safe any more. Look again.",
		errorGit: (words: string) => `Git refused: ${words}`,
		errorGone: "That worktree isn't one Pi Roam made, or it is gone.",
	},
});
