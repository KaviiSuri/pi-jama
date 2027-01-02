// The git layer against real repositories in temporary folders: a card's worktree from start to removal, every way to
// land, and each refusal that must keep work safe.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	baseBranch,
	checkCheckout,
	type LandOptions,
	land,
	makeWorktree,
	mergePullRequest,
	type Place,
	preciousIgnored,
	type Repo,
	type Run,
	removeWorktree,
	repoOf,
	saveWork,
	slug,
	unsavedIn,
	workState,
	worktreePath,
} from "../server/git.ts";

const ENV = {
	...process.env,
	GIT_AUTHOR_NAME: "T",
	GIT_AUTHOR_EMAIL: "t@example.com",
	GIT_COMMITTER_NAME: "T",
	GIT_COMMITTER_EMAIL: "t@example.com",
	GIT_CONFIG_GLOBAL: "/dev/null",
};

const run: Run = (command, { cwd }) =>
	new Promise((resolve) => {
		const [file, args] = typeof command === "string" ? ["sh", ["-c", command]] : [command[0]!, command.slice(1)];
		execFile(file, args, { cwd, env: ENV }, (error, out, err) => {
			resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, out, err });
		});
	});

let root: string;
let top: string;
let repo: Repo;

async function sh(cwd: string, command: string): Promise<string> {
	const answer = await run(command, { cwd });
	assert.equal(answer.code, 0, answer.err);
	return answer.out.trim();
}

const OPTIONS: LandOptions = {
	reviewed: "",
	shape: "squash",
	publish: "local",
	checks: [],
	title: "The card",
	body: "What it did",
	step: async () => {},
};

async function started(name: string): Promise<Place> {
	const place = { path: worktreePath(repo, "", name), branch: `card/${name}`, base: "main" };
	await makeWorktree(run, repo, place, false, "It");
	return place;
}

beforeEach(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), "kanbanestrator-git-")));
	top = join(root, "project");
	await mkdir(top);
	await sh(top, "git init -q -b main && echo one > a && echo .env > .gitignore && git add . && git commit -qm first");
	repo = (await repoOf(run, top))!;
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("a worktree", () => {
	it("is made once, stays out of git status, and is found again", async () => {
		const place = await started("x");
		await makeWorktree(run, repo, place, false, "It");
		assert.equal(await sh(top, "git status --porcelain"), "");
		assert.equal(await sh(place.path, "git branch --show-current"), "card/x");
		assert.equal((await readFile(join(top, ".git/info/exclude"), "utf8")).match(/worktrees/g)?.length, 1);
	});

	it("comes back from its branch when its folder is gone", async () => {
		const place = await started("x");
		await sh(place.path, "echo two > b && git add . && git commit -qm b");
		await rm(place.path, { recursive: true });
		await makeWorktree(run, repo, place, false, "It");
		assert.ok(existsSync(join(place.path, "b")));
	});

	it("accepts either an existing branch or an agent-prepared branch without switching or allocating", async () => {
		const place = await started("old");
		await sh(top, "echo current > newer && git add newer && git commit -qm current");
		await sh(place.path, "echo local > .env");
		await checkCheckout(run, repo, place);
		assert.equal(await sh(place.path, "git branch --show-current"), place.branch);
		assert.ok(!existsSync(join(place.path, "newer")));
		await sh(place.path, "git switch -qc card/new main");
		const next = { ...place, branch: "card/new" };
		await checkCheckout(run, repo, next);
		assert.equal(await sh(place.path, "cat newer .env"), "current\nlocal");
		assert.equal(await sh(top, "git worktree list | wc -l"), "2");
		await sh(place.path, "echo mine > a");
		await assert.rejects(checkCheckout(run, repo, next), /Uncommitted/);
		await assert.rejects(makeWorktree(run, repo, next, false, "retry"), /Uncommitted/);
		assert.equal(await sh(place.path, "cat a && git branch --show-current"), "mine\ncard/new");
	});
	it("rejects a missing checkout, mismatched branch and the project folder without replacing them", async () => {
		const place = await started("old");
		await assert.rejects(checkCheckout(run, repo, { ...place, path: top, branch: "main" }), /isolated/);
		await assert.rejects(checkCheckout(run, repo, { ...place, branch: "card/new" }), /Expected/);
		await rm(place.path, { recursive: true });
		await assert.rejects(checkCheckout(run, repo, place), /linked/);
		assert.ok(!existsSync(place.path));
		assert.equal(await sh(top, "git branch --show-current"), "main");
	});

	it("can live outside the project", () => {
		assert.equal(worktreePath(repo, "../trees", "x"), join(root, "trees/x"));
		assert.equal(worktreePath(repo, "/tmp/trees/", "x"), "/tmp/trees/x");
	});
});

describe("landing", () => {
	for (const [shape, parents] of [
		["squash", 1],
		["merge", 2],
		["rebase", 1],
	] as const) {
		it(`as a ${shape} moves main, updates its checkout and leaves unrelated edits alone`, async () => {
			const place = await started("x");
			await sh(place.path, "echo two > b && git add . && git commit -qm b1 && echo 3 >> b && git commit -qam b2");
			await sh(top, "echo other > c && git add c && git commit -qm c && echo mine >> a");
			if (shape === "rebase") await sh(place.path, "git rebase -q main");
			const answer = await land(run, repo, place, {
				...OPTIONS,
				reviewed: await sh(place.path, "git rev-parse HEAD"),
				shape,
			});
			assert.equal(answer.kind, "landed");
			if (answer.kind !== "landed") return;
			assert.equal(await sh(top, "git rev-parse main"), answer.commit);
			assert.equal(await sh(top, "cat b"), "two\n3");
			assert.equal(await sh(top, "git status --porcelain"), "M a");
			assert.equal((await sh(top, "git show -s --format=%P main")).split(" ").length, parents);
			if (shape !== "rebase") assert.equal(await sh(top, "git show -s --format=%s main"), "The card");
			await removeWorktree(run, repo, place, { tip: answer.tip });
			assert.ok(!existsSync(place.path));
			assert.equal(await sh(top, "git branch --list 'card/*'"), "");
			// Run again, as after a stop: nothing left to do, nothing broken.
			await removeWorktree(run, repo, place, { tip: answer.tip });
		});
	}

	it("gives a conflict to the agent and puts the worktree back", async () => {
		const place = await started("x");
		await sh(place.path, "echo theirs > a && git commit -qam x");
		await sh(top, "echo ours > a && git commit -qam y");
		for (const shape of ["squash", "rebase"] as const) {
			const answer = await land(run, repo, place, {
				...OPTIONS,
				reviewed: await sh(place.path, "git rev-parse HEAD"),
				shape,
			});
			assert.equal(answer.kind, "agent");
			if (answer.kind === "agent") assert.match(answer.text, /conflicts in:\na/);
			assert.equal(await sh(place.path, "git status --porcelain"), "");
			assert.equal(await sh(place.path, "git branch --show-current"), "card/x");
		}
	});

	it("refuses uncommitted work, and overlapping edits in the project folder", async () => {
		const place = await started("x");
		await sh(place.path, "echo new > b");
		assert.equal(
			(await land(run, repo, place, { ...OPTIONS, reviewed: await sh(place.path, "git rev-parse HEAD") })).kind,
			"agent",
		);
		await sh(place.path, "echo theirs > a && git add . && git commit -qm x");
		await sh(top, "echo mine > a");
		const before = await sh(top, "git rev-parse main");
		assert.equal(
			(await land(run, repo, place, { ...OPTIONS, reviewed: await sh(place.path, "git rev-parse HEAD") })).kind,
			"person",
		);
		assert.equal(await sh(top, "git rev-parse main"), before);
		assert.equal(await sh(top, "cat a"), "mine");
	});

	it("rejects commits arriving during checks and leaves the branch intact", async () => {
		const place = await started("x");
		await sh(place.path, "echo b > b && git add . && git commit -qm b");
		await sh(top, "echo c > c && git add . && git commit -qm c");
		await sh(place.path, "git merge -q --no-edit main");
		const failed = await land(run, repo, place, {
			...OPTIONS,
			reviewed: await sh(place.path, "git rev-parse HEAD"),
			checks: ["echo nope; exit 3"],
		});
		assert.ok(failed.kind === "agent" && failed.why === "checks" && failed.text.includes("nope"));
		const late = "test -f b && test -f c && { test -f late || { echo l > late; git add .; git commit -qm late; }; }";
		const answer = await land(run, repo, place, {
			...OPTIONS,
			reviewed: await sh(place.path, "git rev-parse HEAD"),
			checks: [late],
		});
		assert.equal(answer.kind, "agent");
		assert.equal(await sh(place.path, "cat late"), "l");
		assert.equal(await sh(top, "git ls-files late"), "");
	});

	it("answers nothing when the base has it all, and moves a base checked out nowhere", async () => {
		const place = await started("x");
		assert.equal(
			(await land(run, repo, place, { ...OPTIONS, reviewed: await sh(place.path, "git rev-parse HEAD") })).kind,
			"nothing",
		);
		await sh(place.path, "echo b > b && git add . && git commit -qm b");
		await sh(top, "git checkout -qb elsewhere");
		const answer = await land(run, repo, place, { ...OPTIONS, reviewed: await sh(place.path, "git rev-parse HEAD") });
		assert.equal(answer.kind, "landed");
		if (answer.kind === "landed") assert.equal(await sh(top, "git rev-parse main"), answer.commit);
	});

	it("pushes, and lands on top of what others pushed", async () => {
		await sh(root, "git init -q --bare -b main origin.git && git clone -q origin.git other");
		await sh(top, "git remote add origin ../origin.git && git push -q origin main");
		const place = { path: worktreePath(repo, "", "x"), branch: "card/x", base: "main" };
		await makeWorktree(run, repo, place, true, "It");
		await sh(place.path, "echo b > b && git add . && git commit -qm b");
		await sh(
			join(root, "other"),
			"git pull -q origin main && echo o > o && git add . && git commit -qm o && git push -q origin HEAD:main",
		);
		const answer = await land(run, repo, place, {
			...OPTIONS,
			reviewed: await sh(place.path, "git rev-parse HEAD"),
			publish: "push",
		});
		assert.equal(answer.kind, "landed");
		assert.equal(await sh(top, "git rev-parse main"), await sh(join(root, "origin.git"), "git rev-parse main"));
		assert.equal(await sh(top, "cat o b"), "o\nb");
	});
});

it("finishes an unchanged assignment without contacting origin but still fences edits and unknown starts", async () => {
	const place = await started("research");
	await sh(place.path, "git commit --allow-empty -qm inherited");
	const startTip = await sh(place.path, "git rev-parse HEAD");
	const finish = { ...OPTIONS, finishOnly: true, startTip, reviewed: startTip };
	// There is no remote: even a fetch would fail.
	assert.deepEqual(await land(run, repo, place, { ...finish, publish: "pr" }), { kind: "nothing", tip: startTip });
	assert.equal((await land(run, repo, place, { ...finish, startTip: undefined })).kind, "agent");
	await sh(place.path, "echo draft > draft");
	assert.equal((await land(run, repo, place, finish)).kind, "agent");
	await sh(place.path, "git add draft && git commit -qm work");
	assert.equal((await land(run, repo, place, finish)).kind, "agent");
	const reviewed = await sh(place.path, "git rev-parse HEAD");
	assert.equal((await land(run, repo, place, { ...finish, reviewed })).kind, "agent");
	assert.equal(await sh(top, "git log -1 --format=%s"), "first");
});

it("rejects a changed tip or untracked file at publication, even without checks", async () => {
	const place = await started("race");
	const initial = await sh(top, "git rev-parse HEAD");
	await sh(place.path, "echo b > b && git add . && git commit -qm b");
	for (const command of ["echo next >> b && git commit -qam next", "echo mine > draft"]) {
		const reviewed = await sh(place.path, "git rev-parse HEAD");
		const result = await land(run, repo, place, {
			...OPTIONS,
			reviewed,
			step: async (step) => {
				if (step === "publishing") await sh(place.path, command);
			},
		});
		assert.equal(result.kind, "agent");
		assert.equal(await sh(top, "git rev-parse HEAD"), initial);
	}
	assert.equal(await sh(place.path, "cat draft"), "mine");
	assert.equal(await sh(place.path, "git log -1 --format=%s"), "next");
	assert.ok(await mergePullRequest(async () => assert.fail("must not run gh"), repo, "7", "merge", ""));
});

it("discounts only the recorded squash tip with the same tree on base", async () => {
	const place = await started("squash");
	await sh(place.path, "echo b > b && git add . && git commit -qm b");
	const tip = await sh(place.path, "git rev-parse HEAD");
	const commit = await sh(
		top,
		"git merge --squash card/squash >/dev/null && git commit -qm squash && git rev-parse HEAD",
	);
	const read = async (saved: string) => unsavedIn(run, repo, place.path, "main", false, [{ tip, commit: saved }]);
	assert.equal((await read(commit))?.ahead, 0);
	await sh(top, "echo other > c && git add . && git commit -qm other");
	assert.equal((await read(await sh(top, "git rev-parse HEAD")))?.ahead, 1);
	await sh(place.path, "echo draft > draft");
	assert.deepEqual((await read(commit))?.dirty, ["?? draft"]);
	await sh(place.path, "git add . && git commit -qm next");
	assert.equal((await read(commit))?.ahead, 2);
});

it("discounts an older commit of a landed branch, but not one that went another way", async () => {
	const place = await started("squash");
	await sh(place.path, "echo b > b && git add . && git commit -qm b");
	const older = await sh(place.path, "git rev-parse HEAD");
	await sh(place.path, "echo c > c && git add . && git commit -qm c");
	const tip = await sh(place.path, "git rev-parse HEAD");
	const commit = await sh(
		top,
		"git merge --squash card/squash >/dev/null && git commit -qm squash && git rev-parse HEAD",
	);
	const read = async () => unsavedIn(run, repo, place.path, "main", false, [{ tip, commit }]);
	await sh(place.path, `git reset -q --hard ${older}`);
	assert.equal((await read())?.ahead, 0);
	await sh(place.path, "echo d > d && git add . && git commit -qm d");
	assert.equal((await read())?.ahead, 2);
});

describe("unlanded work", () => {
	it("is never removed without force", async () => {
		const place = await started("x");
		await sh(place.path, "echo b > b");
		assert.deepEqual((await workState(run, repo, place)).dirty, ["?? b"]);
		await assert.rejects(removeWorktree(run, repo, place, { tip: "" }));
		await saveWork(run, place);
		assert.equal((await workState(run, repo, place)).ahead, 1);
		await removeWorktree(run, repo, place, { tip: "", keepBranch: true });
		assert.equal(await sh(top, "git show card/x:b"), "b");
		await assert.rejects(removeWorktree(run, repo, place, { tip: "" }), /haven't landed/);
		await removeWorktree(run, repo, place, { tip: "", force: true });
		assert.equal(await sh(top, "git branch --list 'card/*'"), "");
	});

	it("names ignored files that look like someone's data", async () => {
		const place = await started("x");
		await sh(place.path, "echo KEY=1 > .env");
		assert.deepEqual(await preciousIgnored(run, repo, place), [".env"]);
		await sh(top, "echo KEY=1 > .env");
		assert.deepEqual(await preciousIgnored(run, repo, place), []);
	});
});

it("finds the base branch and says when there is no commit", async () => {
	assert.equal(await baseBranch(run, repo, ""), "main");
	await assert.rejects(baseBranch(run, repo, "gone"), /no branch/);
	const empty = join(root, "empty");
	await mkdir(empty);
	assert.equal(await repoOf(run, empty), undefined);
	await sh(empty, "git init -q -b main");
	await assert.rejects(baseBranch(run, (await repoOf(run, empty))!, ""), /first commit/);
});

it("makes names from titles", () => {
	assert.equal(slug("Größere Übersicht: Fix THE bug!"), "grossere-ubersicht-fix-the-bug");
	assert.equal(slug("日本"), "card");
});
