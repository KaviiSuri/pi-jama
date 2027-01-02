// The git work behind cards, on whatever machine the repository is on: a worktree and branch per started card, landing
// its branch into the base, and keeping the checkout for the session. A conflict, failing check or overlapping edits
// is an answer (`LandAnswer`), never something solved here.
//
// Rules: merging happens in the card's worktree, never in the project folder; what lands is exactly the tree that was
// checked; the base only moves forward from the commit the branch was brought up to; nothing is removed that isn't in
// the base unless the caller says discard. Every step looks at what is there first, so each can run again after a stop.

import { markCommand } from "../../../lib/worktree-mark.ts";

/** What a program answered. */
export type RunResult = { readonly code: number; readonly out: string; readonly err: string };

/** Runs a program (a list) or a shell command (a string) in `cwd` on the repository's machine. */
export type Run = (
	command: string | readonly string[],
	/** `keep`: the most characters of its output that are kept. */
	options: { readonly cwd: string; readonly timeout?: number; readonly keep?: number },
) => Promise<RunResult>;

/** A failure in words a person can act on. */
export class GitProblem extends Error {}

/** How long a command people configured (setup, checks) may run, in seconds. */
const COMMAND_TIMEOUT = 30 * 60;
const GIT_TIMEOUT = 5 * 60;

/** How much of a command's output a problem keeps: its end, where failures say what went wrong. */
const TAIL = 4_000;

/** How often a landing starts over because the base moved meanwhile. */
const LAND_TRIES = 4;

/** The repository a board's folder is in. */
export type Repo = {
	/** The checkout's top folder. */
	readonly top: string;
	/** The board's folder below it (`""`: the top itself; else ending in `/`). */
	readonly prefix: string;
	/** Shared by every worktree of the repository: what landings queue by. */
	readonly common: string;
};

async function git(run: Run, cwd: string, args: readonly string[]): Promise<RunResult> {
	return run(["git", ...args], { cwd, timeout: GIT_TIMEOUT });
}

/** Git's answer, trimmed; a failure throws git's own words. */
async function must(run: Run, cwd: string, args: readonly string[]): Promise<string> {
	const answer = await git(run, cwd, args);
	if (answer.code !== 0) throw new GitProblem(words(answer, `git ${args[0]} failed`));
	return answer.out.trim();
}

function words(answer: RunResult, otherwise: string): string {
	const text = (answer.err.trim() || answer.out.trim()).slice(-TAIL);
	return text === "" ? otherwise : text;
}

/** The repository holding `folder`; `undefined` when it is in none. */
export async function repoOf(run: Run, folder: string): Promise<Repo | undefined> {
	const top = await git(run, folder, ["rev-parse", "--show-toplevel"]);
	// A failed machine or Git probe is not permission to use the shared folder.
	if (top.code !== 0) {
		if (top.err.includes("not a git repository")) return undefined;
		throw new GitProblem(words(top, "Cannot check the project repository."));
	}
	const prefix = await must(run, folder, ["rev-parse", "--show-prefix"]);
	const common = await must(run, folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	return { top: top.out.trim(), prefix, common };
}

async function commitOf(run: Run, cwd: string, ref: string): Promise<string | undefined> {
	const answer = await git(run, cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
	return answer.code === 0 ? answer.out.trim() : undefined;
}

export async function checkoutTip(run: Run, path: string): Promise<string> {
	return must(run, path, ["rev-parse", "--verify", "HEAD^{commit}"]);
}

/** The branch work lands in: `asked`, else the remote's default, `main`, `master`, or the one checked out. */
export async function baseBranch(run: Run, repo: Repo, asked: string): Promise<string> {
	if (asked !== "") {
		if ((await commitOf(run, repo.top, `refs/heads/${asked}`)) === undefined)
			throw new GitProblem(`There is no branch “${asked}” in ${repo.top}.`);
		return asked;
	}
	const remote = await git(run, repo.top, ["symbolic-ref", "--short", "--quiet", "refs/remotes/origin/HEAD"]);
	const candidates = [...(remote.code === 0 ? [remote.out.trim().replace(/^origin\//, "")] : []), "main", "master"];
	for (const name of candidates) if ((await commitOf(run, repo.top, `refs/heads/${name}`)) !== undefined) return name;
	const head = await git(run, repo.top, ["symbolic-ref", "--short", "--quiet", "HEAD"]);
	const name = head.out.trim();
	if (head.code === 0 && (await commitOf(run, repo.top, `refs/heads/${name}`)) !== undefined) return name;
	throw new GitProblem("The repository has no commit to start from yet. Make a first commit, then retry.");
}

/** One worktree as git lists it. */
type Listed = { readonly path: string; readonly branch: string | undefined };

async function worktrees(run: Run, repo: Repo): Promise<Listed[]> {
	const out = await must(run, repo.top, ["worktree", "list", "--porcelain"]);
	return out.split("\n\n").flatMap((block) => {
		const lines = block.split("\n");
		const path = lines.find((line) => line.startsWith("worktree "))?.slice(9);
		const branch = lines.find((line) => line.startsWith("branch refs/heads/"))?.slice(18);
		return path === undefined ? [] : [{ path, branch }];
	});
}

/** Where a card's worktree goes: `folder` (the board's setting) relative to the repository unless a full path. */
export function worktreePath(repo: Repo, folder: string, name: string): string {
	const own = repo.top.split("/").at(-1) ?? "";
	const base = folder === "" ? ".worktrees" : folder.replace(/\/+$/, "").replaceAll("{repo}", own);
	return base.startsWith("/") ? `${base}/${name}` : normalized(`${repo.top}/${base}/${name}`);
}

function normalized(path: string): string {
	const parts: string[] = [];
	for (const part of path.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") parts.pop();
		else parts.push(part);
	}
	return `/${parts.join("/")}`;
}

/** Keeps worktrees inside the repository out of `git status`, without touching the project's own files. */
async function exclude(run: Run, repo: Repo, path: string): Promise<void> {
	if (!path.startsWith(`${repo.top}/`)) return;
	const inside = path.slice(repo.top.length + 1, path.lastIndexOf("/"));
	const line = `/${inside}/`;
	if (inside === "") return;
	const answer = await run(
		[
			"sh",
			"-c",
			'mkdir -p "$1/info" && touch "$1/info/exclude" && { grep -qxF "$2" "$1/info/exclude" || printf "\\n%s\\n" "$2" >> "$1/info/exclude"; }',
			"sh",
			repo.common,
			line,
		],
		{ cwd: repo.top, timeout: 30 },
	);
	if (answer.code !== 0) throw new GitProblem(words(answer, "Could not write .git/info/exclude"));
}

/** A card's place in the repository, decided before anything is made. */
export type Place = { readonly path: string; readonly branch: string; readonly base: string };

/** New cards on different boards can have the same number and slug. Never take another session's checkout. */
export async function occupied(run: Run, repo: Repo, place: Place): Promise<boolean> {
	return (
		(await worktrees(run, repo)).some((w) => w.path === place.path || w.branch === place.branch) ||
		(await commitOf(run, repo.top, `refs/heads/${place.branch}`)) !== undefined
	);
}

/** Verify the agent's choice without switching branches, fetching, or allocating a checkout. */
export async function checkCheckout(run: Run, repo: Repo, place: Place): Promise<void> {
	const { path, branch, base } = place;
	if (path === repo.top || branch === base || branch === "main" || !branch)
		throw new GitProblem("Choose an isolated worktree and a non-base branch.");
	const here = await repoOf(run, path).catch((error: unknown) => {
		throw new GitProblem(`Cannot verify the linked worktree at ${path}: ${String(error)}`);
	});
	if (
		here?.top !== path ||
		here.common !== repo.common ||
		(await must(run, path, ["rev-parse", "--path-format=absolute", "--git-dir"])) === repo.common
	)
		throw new GitProblem("Choose a linked worktree in this repository.");
	if ((await must(run, path, ["symbolic-ref", "--quiet", "HEAD"])) !== `refs/heads/${branch}`)
		throw new GitProblem(`Expected ${branch} in ${path}.`);
	if (await must(run, path, ["status", "--porcelain", "--untracked-files=all"]))
		throw new GitProblem(`Uncommitted changes in ${path}. The checkout was left untouched.`);
}

/** Makes the worktree and branch of `place`, or finds them as an earlier try left them. */
export async function makeWorktree(
	run: Run,
	repo: Repo,
	place: Place,
	remote: boolean,
	/** What it is for, in the person's words. */
	label: string,
	/** The commit a new branch begins at, where that isn't the base. */
	head?: string,
): Promise<void> {
	await must(run, repo.top, ["worktree", "prune"]);
	const there = (await worktrees(run, repo)).find((each) => each.branch === place.branch);
	if (there !== undefined) {
		if (there.path !== place.path) throw new GitProblem(`Branch ${place.branch} is in use elsewhere.`);
		if (head === undefined && (await must(run, place.path, ["status", "--porcelain", "--untracked-files=all"])))
			throw new GitProblem(`Uncommitted changes in ${place.path}. The checkout was left untouched.`);
		return;
	}
	await exclude(run, repo, place.path);
	const kept = (await commitOf(run, repo.top, `refs/heads/${place.branch}`)) !== undefined;
	if (remote && !kept) await must(run, repo.top, ["fetch", "--quiet", "origin", place.base]);
	const from = head ?? (remote ? `refs/remotes/origin/${place.base}` : `refs/heads/${place.base}`);
	const args = kept ? [place.path, place.branch] : ["--no-track", "-b", place.branch, place.path, from];
	// The repository's checkout hook runs in it, and may install what the project needs: that takes its time.
	const added = await run(["git", "worktree", "add", "--quiet", ...args], { cwd: repo.top, timeout: COMMAND_TIMEOUT });
	if (added.code === 0) {
		// The worktree plugin's cleanup page lists what carries this note, and nothing else.
		await run(markCommand(label), { cwd: place.path });
		return;
	}
	// A hook that failed leaves the worktree there, half set up: gone, so the next try sets it up again. Only ours: git
	// also fails where something else is in the way.
	const half = (await worktrees(run, repo)).find((each) => each.branch === place.branch);
	if (half !== undefined && half.path === place.path) {
		await git(run, repo.top, ["worktree", "remove", "--force", half.path]);
		if (!kept) await git(run, repo.top, ["branch", "--quiet", "-D", place.branch]);
	}
	throw new GitProblem(`Making the worktree failed.\n${words(added, "git worktree add failed")}`);
}

/** What a folder of the repository holds that work started from the base wouldn't have. */
export type Unsaved = {
	readonly top: string;
	/** `""`: a detached commit. */
	readonly branch: string;
	/** Whether it is a worktree beside the main checkout. */
	readonly linked: boolean;
	readonly head: string;
	readonly dirty: readonly string[];
	/** Commits the base doesn't have. */
	readonly ahead: number;
};

/** Reads `folder`; `undefined`: it is in another repository, or in none. */
export async function unsavedIn(
	run: Run,
	repo: Repo,
	folder: string,
	base: string,
	remote: boolean,
	landed: readonly { tip: string; commit: string }[] = [],
): Promise<Unsaved | undefined> {
	const at = await repoOf(run, folder);
	if (at === undefined || at.common !== repo.common) return undefined;
	const head = await must(run, at.top, ["rev-parse", "HEAD"]);
	const from = await commitOf(run, at.top, remote ? `refs/remotes/origin/${base}` : `refs/heads/${base}`);
	const own = await must(run, at.top, ["rev-parse", "--path-format=absolute", "--git-dir"]);
	const status = await must(run, at.top, ["status", "--porcelain", "--untracked-files=all"]);
	// Squash leaves the source outside the base history. Only discount this exact
	// recorded tip, with a tree identical to the landed commit still on the base.
	let included = false;
	for (const saved of landed) {
		if (!from || saved.tip !== head || !saved.commit) continue;
		if (
			(await git(run, at.top, ["merge-base", "--is-ancestor", saved.commit, from])).code === 0 &&
			(await must(run, at.top, ["rev-parse", `${head}^{tree}`])) ===
				(await must(run, at.top, ["rev-parse", `${saved.commit}^{tree}`]))
		) {
			included = true;
			break;
		}
	}
	return {
		top: at.top,
		branch: (await git(run, at.top, ["symbolic-ref", "--short", "--quiet", "HEAD"])).out.trim(),
		linked: own !== at.common,
		head,
		dirty: status.split("\n").filter((line) => line !== ""),
		ahead:
			included || from === undefined
				? 0
				: Number(await must(run, at.top, ["rev-list", "--count", `${from}..${head}`])),
	};
}

/**
 * Takes the uncommitted changes of checkout `from` to worktree `to`, by a stash named `name`: one a restart left is found
 * again. Where they don't fit they go back to where they were.
 */
export async function carryOver(run: Run, from: string, to: string, name: string): Promise<void> {
	if ((await must(run, from, ["status", "--porcelain"])) !== "")
		await must(run, from, ["stash", "push", "--quiet", "--include-untracked", "-m", name]);
	const kept = (await must(run, from, ["stash", "list", "--format=%gd %s"])).split("\n");
	const ref = kept.find((line) => line.endsWith(name))?.split(" ")[0];
	if (ref === undefined) return;
	const applied = await git(run, to, ["stash", "apply", "--quiet", ref]);
	if (applied.code !== 0) {
		await git(run, from, ["stash", "pop", "--quiet", ref]);
		throw new GitProblem(words(applied, "The uncommitted changes couldn't be taken along."));
	}
	await must(run, from, ["stash", "drop", "--quiet", ref]);
}

/** Where a board's work lands in this repository: a pull request takes GitHub; without it, the local branch. */
export async function publishIn(run: Run, repo: Repo, wanted: Publish): Promise<Publish> {
	if (wanted !== "pr") return wanted;
	// As written, not as rewritten: a host's alias still says which host.
	const origin = await git(run, repo.top, ["config", "--get", "remote.origin.url"]);
	return origin.code === 0 && /^(\w+:\/\/)?([^@/]*@)?[^/:]*github[^/:]*[:/]/i.test(origin.out) ? "pr" : "local";
}

/** Runs the commands people set for the board, in order; the first failure's words, or none. */
export async function runCommands(run: Run, cwd: string, commands: readonly string[]): Promise<string | undefined> {
	for (const command of commands) {
		const answer = await run(command, { cwd, timeout: COMMAND_TIMEOUT });
		if (answer.code !== 0) {
			const output = `${answer.out}\n${answer.err}`.trim().slice(-TAIL);
			return `\`${command}\` failed with exit code ${answer.code}.\n${output}`;
		}
	}
	return undefined;
}

/** What a card's worktree holds that the base doesn't. */
export type WorkState = {
	/** Changed or new files not committed, as `git status --porcelain` lists them. */
	readonly dirty: readonly string[];
	/** Commits the base doesn't have. */
	readonly ahead: number;
	/** The branch's commit; `""`: no branch. */
	readonly tip: string;
	readonly exists: boolean;
};

/** Reads what `place` holds now. `landed`: the branch commit already landed (a squash leaves it out of the base). */
export async function workState(run: Run, repo: Repo, place: Place, landed = ""): Promise<WorkState> {
	const tip = (await commitOf(run, repo.top, `refs/heads/${place.branch}`)) ?? "";
	const exists = (await worktrees(run, repo)).some((each) => each.branch === place.branch);
	const reachable = exists && (await git(run, place.path, ["rev-parse", "--git-dir"])).code === 0;
	const status = reachable ? await must(run, place.path, ["status", "--porcelain"]) : "";
	const dirty = status === "" ? [] : status.split("\n");
	if (tip === "" || tip === landed) return { dirty, ahead: 0, tip, exists: reachable };
	const against = (await commitOf(run, repo.top, `refs/heads/${place.base}`)) === undefined ? "HEAD" : place.base;
	const count = await must(run, repo.top, ["rev-list", "--count", `${against}..${tip}`]);
	return { dirty, ahead: Number(count), tip, exists: reachable };
}

export type Shape = "squash" | "merge" | "rebase";
export type Publish = "local" | "push" | "pr";

export type LandOptions = {
	readonly reviewed: string;
	readonly guard?: () => Promise<void>;
	readonly pr?: string;
	readonly finishOnly?: boolean;
	readonly startTip?: string | undefined;
	readonly shape: Shape;
	readonly publish: Publish;
	readonly checks: readonly string[];
	readonly title: string;
	readonly body: string;
	/** Told before each part, for people watching. */
	readonly step: (step: "updating" | "checking" | "publishing") => Promise<void>;
};

export type LandAnswer =
	/** `commit` is in the base; `tip` is the branch's commit it came from. `note`: something left for a person. */
	| {
			readonly kind: "landed";
			readonly commit: string;
			/** The base before it. */
			readonly from: string;
			readonly tip: string;
			readonly note?: string;
	  }
	/** No work from this assignment to publish. */
	| { readonly kind: "nothing"; readonly tip: string }
	/** A pull request is open at `url`. */
	| { readonly kind: "pr"; readonly url: string; readonly tip: string }
	/** For the card's agent: `text` says what to solve. */
	| { readonly kind: "agent"; readonly why: "conflict" | "checks" | "dirty"; readonly text: string }
	/** For a person. */
	| { readonly kind: "person"; readonly text: string };

const stale = (): LandAnswer => ({
	kind: "agent",
	why: "dirty",
	text: "The reviewed checkout changed or has no pinned revision. Preserve all edits and offer a fresh review.",
});

export async function matchesReview(run: Run, place: Place, tip: string): Promise<boolean> {
	return (
		!!tip &&
		(await git(run, place.path, ["symbolic-ref", "--quiet", "HEAD"])).out.trim() === `refs/heads/${place.branch}` &&
		(await must(run, place.path, ["status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"])) ===
			"" &&
		(await commitOf(run, place.path, "HEAD")) === tip
	);
}

/** Lands the branch of `place` into its base. Safe to run again: a landing already in the base answers `nothing`. */
export async function land(run: Run, repo: Repo, place: Place, options: LandOptions): Promise<LandAnswer> {
	const remote = options.publish !== "local";
	const baseRef = remote ? `refs/remotes/origin/${place.base}` : `refs/heads/${place.base}`;
	for (let attempt = 0; attempt < LAND_TRIES; attempt++) {
		await options.step("updating");
		const tip = options.reviewed;
		const valid = async () => {
			await options.guard?.();
			return matchesReview(run, place, tip);
		};
		if (!(await valid())) return stale();
		// An unchanged assignment needs neither the remote nor a PR, even if its starting commit is unpublished.
		if (options.finishOnly && tip === options.startTip) return { kind: "nothing", tip };
		if (remote) await must(run, repo.top, ["fetch", "--quiet", "origin", place.base]);
		const from = await commitOf(run, repo.top, baseRef);
		if (from === undefined) return { kind: "person", text: `The branch “${place.base}” is gone.` };
		if (!(await valid())) return stale();
		if ((await git(run, place.path, ["merge-base", "--is-ancestor", tip, from])).code === 0)
			return { kind: "nothing", tip };
		if (options.finishOnly) return stale();
		// Compute from immutable objects. Merging/rebasing the live checkout could
		// include an intervening commit or rewrite a person's branch on conflict.
		let tree = await must(run, repo.top, ["rev-parse", `${tip}^{tree}`]);
		if ((await git(run, repo.top, ["merge-base", "--is-ancestor", from, tip])).code !== 0) {
			const merged = await git(run, repo.top, [
				"merge-tree",
				"--write-tree",
				"--name-only",
				"--no-messages",
				from,
				tip,
			]);
			if (merged.code !== 0)
				return {
					kind: "agent",
					why: "conflict",
					text: `Bringing ${place.base} into the branch conflicts in:\n${merged.out.trim().split("\n").slice(1).join("\n") || merged.err}`,
				};
			tree = merged.out.trim();
			if (options.checks.length || (options.shape === "rebase" && options.publish !== "pr"))
				return {
					kind: "agent",
					why: "conflict",
					text: "The base moved. Update the branch before checking the combined result.",
				};
		}
		if (tree === (await must(run, repo.top, ["rev-parse", `${from}^{tree}`]))) return { kind: "nothing", tip };
		if (options.checks.length) {
			await options.step("checking");
			const failed = await runCommands(run, place.path, options.checks);
			if (!(await valid())) return stale();
			if (failed !== undefined) return { kind: "agent", why: "checks", text: failed };
		}
		await options.step("publishing");
		if (!(await valid())) return stale();
		if (options.publish === "pr")
			return options.pr ? { kind: "pr", url: options.pr, tip } : pullRequest(run, place, options, tip);
		const message = options.body.trim() === "" ? options.title : `${options.title}\n\n${options.body.trim()}`;
		const commit =
			options.shape === "rebase"
				? tip
				: await must(run, repo.top, [
						"commit-tree",
						tree,
						"-p",
						from,
						...(options.shape === "merge" ? ["-p", tip] : []),
						"-m",
						message,
					]);
		if (!(await valid())) return stale();
		if (options.publish === "push") {
			const pushed = await git(run, repo.top, ["push", "--quiet", "origin", `${commit}:refs/heads/${place.base}`]);
			if (pushed.code !== 0) {
				await must(run, repo.top, ["fetch", "--quiet", "origin", place.base]);
				if ((await commitOf(run, repo.top, baseRef)) !== from) continue; // Someone else landed first.
				return { kind: "person", text: `The push was refused.\n${words(pushed, "")}` };
			}
			await must(run, repo.top, ["fetch", "--quiet", "origin", place.base]);
			const local = await forward(run, repo, place.base, commit);
			return {
				kind: "landed",
				commit,
				from,
				tip,
				...(local === undefined ? {} : { note: `Pushed, but your local ${place.base} wasn't updated. ${local}` }),
			};
		}
		const refused = await forward(run, repo, place.base, commit, valid);
		if (refused === undefined) return { kind: "landed", commit, from, tip };
		if ((await commitOf(run, repo.top, baseRef)) !== from) continue;
		return { kind: "person", text: refused };
	}
	return { kind: "person", text: `“${place.base}” kept moving while this card was landing. Try again.` };
}

/**
 * Moves local branch `base` forward to `commit`: where it is checked out, there (git keeps unrelated edits and refuses
 * overlapping ones), else directly. Why not, in words, when it can't.
 */
async function forward(
	run: Run,
	repo: Repo,
	base: string,
	commit: string,
	valid?: () => Promise<boolean>,
): Promise<string | undefined> {
	const old = await commitOf(run, repo.top, `refs/heads/${base}`);
	if (old === undefined || old === commit) return undefined;
	if ((await git(run, repo.top, ["merge-base", "--is-ancestor", old, commit])).code !== 0)
		return `Your local ${base} has commits of its own.`;
	const checkout = (await worktrees(run, repo)).find((each) => each.branch === base);
	if (checkout !== undefined) {
		if (
			(await must(run, checkout.path, ["symbolic-ref", "HEAD"])) !== `refs/heads/${base}` ||
			(valid && !(await valid()))
		)
			return "Checkout changed before publication. Offer a fresh review.";
		const merged = await git(run, checkout.path, ["merge", "--quiet", "--ff-only", "--no-overwrite-ignore", commit]);
		return merged.code === 0 ? undefined : words(merged, `Could not update ${base} in ${checkout.path}.`);
	}
	if (valid && !(await valid())) return "Checkout changed before publication. Offer a fresh review.";
	const moved = await git(run, repo.top, ["update-ref", `refs/heads/${base}`, commit, old]);
	return moved.code === 0 ? undefined : words(moved, `Could not update ${base}.`);
}

/** Puts what the branch holds now on GitHub, for people to look at: its pull request, opened or brought up to date. */
export async function offerPullRequest(
	run: Run,
	place: Place,
	options: Pick<LandOptions, "title" | "body" | "reviewed" | "guard">,
): Promise<{ readonly url: string } | { readonly error: string }> {
	const answer = await pullRequest(run, place, options, options.reviewed);
	if (answer.kind === "pr") return { url: answer.url };
	return { error: answer.kind === "person" ? answer.text : "The pull request couldn't be opened." };
}

/** Merges an approved pull request at `tip`; why not, in words, when GitHub refuses. */
export async function mergePullRequest(
	run: Run,
	repo: Repo,
	url: string,
	shape: Shape,
	tip: string,
): Promise<string | undefined> {
	if (!tip) return "A fresh review is required.";
	const merged = await run(["gh", "pr", "merge", url, `--${shape}`, "--match-head-commit", tip], {
		cwd: repo.top,
		timeout: 120,
	});
	return merged.code === 0 ? undefined : words(merged, "GitHub refused to merge the pull request.");
}

/** Brings the base home after a merge on GitHub and removes the branch there; what didn't work is only a note. */
export async function broughtHome(run: Run, repo: Repo, place: Place, commit: string, tip: string): Promise<string> {
	await git(run, repo.top, ["fetch", "--quiet", "origin", place.base]);
	await git(run, repo.top, [
		"push",
		"--quiet",
		`--force-with-lease=refs/heads/${place.branch}:${tip}`,
		"origin",
		"--delete",
		place.branch,
	]);
	const local = commit === "" ? undefined : await forward(run, repo, place.base, commit);
	return local === undefined ? "" : `Merged, but your local ${place.base} wasn't updated. ${local}`;
}

/** The failing checks of a pull request, as an agent can go on from. */
export async function failingChecks(run: Run, repo: Repo, url: string): Promise<string> {
	const answer = await run(["gh", "pr", "checks", url], { cwd: repo.top, timeout: 60 });
	return `${answer.out}\n${answer.err}`.trim().slice(0, 4_000);
}

async function pullRequest(
	run: Run,
	place: Place,
	options: Pick<LandOptions, "title" | "body" | "guard">,
	tip: string,
): Promise<LandAnswer> {
	await options.guard?.();
	if (!(await matchesReview(run, place, tip))) return stale();
	const pushed = await git(run, place.path, ["push", "--quiet", "origin", `${tip}:refs/heads/${place.branch}`]);
	if (pushed.code !== 0) return { kind: "person", text: `The branch couldn't be pushed.\n${words(pushed, "")}` };
	const known = await run(["gh", "pr", "view", place.branch, "--json", "url,state"], { cwd: place.path, timeout: 60 });
	const open = known.code === 0 ? (JSON.parse(known.out) as { url: string; state: string }) : undefined;
	if (open?.state === "OPEN") return { kind: "pr", url: open.url, tip };
	await options.guard?.();
	if (!(await matchesReview(run, place, tip))) return stale();
	const made = await run(
		[
			"gh",
			"pr",
			"create",
			"--base",
			place.base,
			"--head",
			place.branch,
			"--title",
			options.title,
			"--body",
			options.body,
		],
		{ cwd: place.path, timeout: 120 },
	);
	if (made.code !== 0) return { kind: "person", text: `The pull request couldn't be opened.\n${words(made, "")}` };
	return { kind: "pr", url: made.out.trim().split("\n").at(-1) ?? "", tip };
}

/** A pull request's state now, from `gh`; `commit`: what it was merged as. */
export async function pullRequestState(
	run: Run,
	repo: Repo,
	url: string,
): Promise<{
	readonly head: string;
	readonly baseOid: string;
	readonly base: string;
	readonly branch: string;
	readonly state: "OPEN" | "MERGED" | "CLOSED";
	readonly commit: string;
	readonly checks: "none" | "pending" | "passing" | "failing";
	readonly verdict: "none" | "required" | "approved" | "changes";
}> {
	const answer = await run(
		[
			"gh",
			"pr",
			"view",
			url,
			"--json",
			"state,mergeCommit,statusCheckRollup,reviewDecision,headRefOid,baseRefOid,baseRefName,headRefName",
		],
		{
			cwd: repo.top,
			timeout: 60,
		},
	);
	if (answer.code !== 0) throw new GitProblem(words(answer, "gh could not read the pull request"));
	const read = JSON.parse(answer.out) as {
		state: "OPEN" | "MERGED" | "CLOSED";
		headRefOid: string;
		baseRefOid: string;
		baseRefName: string;
		headRefName: string;
		mergeCommit: { oid: string } | null;
		statusCheckRollup?: readonly Check[] | null;
		reviewDecision?: string | null;
	};
	return {
		head: read.headRefOid,
		baseOid: read.baseRefOid,
		base: read.baseRefName,
		branch: read.headRefName,
		state: read.state,
		commit: read.mergeCommit?.oid ?? "",
		checks: checksOf(read.statusCheckRollup ?? []),
		verdict:
			read.reviewDecision === "APPROVED"
				? "approved"
				: read.reviewDecision === "CHANGES_REQUESTED"
					? "changes"
					: read.reviewDecision === "REVIEW_REQUIRED"
						? "required"
						: "none",
	};
}

/** A check run (`status`, `conclusion`) or a commit status (`state`), as `gh` answers them. */
type Check = { readonly status?: string; readonly conclusion?: string; readonly state?: string };

/** All checks as one word: a failure outweighs one still running. */
export function checksOf(checks: readonly Check[]): "none" | "pending" | "passing" | "failing" {
	const each = checks.map((check) => {
		const word = (check.state ?? (check.status === "COMPLETED" ? check.conclusion : "PENDING")) || "PENDING";
		if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(word)) return "passing";
		return ["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS"].includes(word) ? "pending" : "failing";
	});
	return each.includes("failing")
		? "failing"
		: each.includes("pending")
			? "pending"
			: each.length > 0
				? "passing"
				: "none";
}

/**
 * Ignored files a removal would delete that are likely someone's data: settings and databases, not dependencies, builds
 * or caches; a copy of the project's own is none.
 */
export async function preciousIgnored(run: Run, repo: Repo, place: Place): Promise<string[]> {
	const out = await git(run, place.path, [
		"status",
		"--porcelain",
		"--ignored=traditional",
		"--untracked-files=normal",
	]);
	if (out.code !== 0) return [];
	const found = out.out
		.split("\n")
		.filter((line) => line.startsWith("!! "))
		.map((line) => line.slice(3))
		.filter((path) => PRECIOUS.test(path.replace(/\/$/, "").split("/").at(-1) ?? ""));
	const own: string[] = [];
	for (const path of found) {
		const same = await run(["cmp", "-s", `${repo.top}/${path}`, `${place.path}/${path}`], {
			cwd: place.path,
			timeout: 60,
		});
		if (same.code !== 0) own.push(path);
	}
	return own;
}

/** Settings and databases: what people edit by hand or fill with data. */
const PRECIOUS = /^\.env(\..+)?$|\.(sqlite3?|db|pem|key)$/;

/**
 * Removes the worktree and branch of `place`. Without `force`, git refuses modified or untracked files, and the branch
 * goes only while it is still at `tip`, the commit that landed. `keepBranch` leaves the branch. Safe to repeat.
 */
export async function removeWorktree(
	run: Run,
	repo: Repo,
	place: Place,
	options: { readonly tip: string; readonly force?: boolean; readonly keepBranch?: boolean },
): Promise<void> {
	await must(run, repo.top, ["worktree", "prune"]);
	const there = (await worktrees(run, repo)).find((each) => each.branch === place.branch || each.path === place.path);
	if (there && (there.path !== place.path || there.branch !== place.branch))
		throw new GitProblem("The checkout changed. It was left untouched.");
	if (
		there &&
		!options.force &&
		!options.keepBranch &&
		(await commitOf(run, repo.top, `refs/heads/${place.branch}`)) !== options.tip
	)
		throw new GitProblem("The branch has commits that haven't landed.");
	if (there !== undefined)
		await must(run, repo.top, ["worktree", "remove", ...(options.force ? ["--force"] : []), there.path]);
	if (options.keepBranch) return;
	const tip = await commitOf(run, repo.top, `refs/heads/${place.branch}`);
	if (tip === undefined) return;
	if (!options.force && tip !== options.tip)
		throw new GitProblem(`The branch ${place.branch} has commits that haven't landed.`);
	await must(run, repo.top, ["update-ref", "-d", `refs/heads/${place.branch}`, tip]);
}

/** Commits everything in the worktree, so keeping the branch keeps the work. */
export async function saveWork(run: Run, place: Place): Promise<void> {
	await must(run, place.path, ["add", "-A"]);
	await must(run, place.path, [
		"commit",
		"--quiet",
		"--no-verify",
		"-m",
		"Unfinished work, saved when its card was put away",
	]);
}

/** A short name for a branch and folder from a card's title. */
export function slug(title: string): string {
	const plain = title
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replaceAll("ß", "ss")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40)
		.replace(/-+$/, "");
	return plain === "" ? "card" : plain;
}
