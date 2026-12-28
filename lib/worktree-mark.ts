// Who made a git worktree can't be told from its folder. Whoever makes one here leaves a note in git's own folder for it
// (never in the worktree itself), which goes when the worktree goes: only those are ever offered for cleaning up.

/** The note's file name. */
export const MARK = "pi-roam";

/** A program that notes that Pi Roam made the worktree it runs in, for `label`: a chat's words, a subtask's title. */
export const markCommand = (label: string): string[] => [
	"sh",
	"-c",
	`printf '%s' "$1" > "$(git rev-parse --absolute-git-dir)/${MARK}"`,
	"sh",
	label.replace(/\s+/g, " ").trim().slice(0, 200),
];
