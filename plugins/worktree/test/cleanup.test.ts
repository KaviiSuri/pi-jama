// The cleanup page's server side on a real temporary Pi and throwaway repositories: what it lists, what it calls safe,
// and what it must never remove.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { setupCopy } from "../../../derived/board/test/script.ts";
import { markCommand } from "../../../lib/worktree-mark.ts";
import { Cleanup, type Tree } from "../contract.ts";

const ROOT = await setupCopy();
let t: TestServer;
let home: string;
let main: string;
let owner: PagePerson;
let project: WorkspaceId;
let machine: MachineId;
const sh = (cwd: string, script: string) => execFileSync("sh", ["-c", script], { cwd, encoding: "utf8" });

beforeEach(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), "cleanup-")));
	main = join(home, "app");
	await mkdir(main);
	sh(
		main,
		"git init -q -b main; git config user.name T; git config user.email t@example.com; echo 1 > a; printf 'node_modules/\\n.env\\n' > .gitignore; echo KEY=1 > .env; git add .; git commit -qm first",
	);
	t = await testServer({ plugins: [ROOT] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const by = { kind: "person", person: owner.person } as const;
		const input = { folder: ids.folder(main), machine };
		const asked = { workspace: await things.pi({}, ctx), name: "App", input, by };
		project = (await makeWorkspace(things, Project, asked, ctx)).workspace;
	}, context);
});
afterEach(async () => {
	await t?.close(context);
	await rm(home, { recursive: true, force: true });
});

/** A worktree beside the repository; `ours`: with the note Pi Roam leaves. */
function tree(name: string, ours = true): string {
	const path = join(`${main}.worktrees`, name);
	sh(main, `git worktree add -q -b ${name} '${path}'`);
	if (ours) {
		const [command, ...args] = markCommand(`Chat ${name}`);
		execFileSync(command!, args, { cwd: path });
	}
	return path;
}
const page = async () =>
	(await t.client(owner, context)).root(async (ctx) => (await ctx.get(Cleanup, {})).look({}, ctx), context);
const remove = async ({ path, seen }: Tree, lose: boolean) =>
	(await t.client(owner, context)).root(
		async (ctx) => (await ctx.get(Cleanup, {})).remove({ machine, path, seen, lose }, ctx),
		context,
	);

it("lists only what Pi Roam made, and says what is safe", async () => {
	const clean = tree("clean");
	sh(clean, "mkdir node_modules; echo x > node_modules/x; cp ../../app/.env .env");
	const dirty = tree("dirty");
	writeFileSync(join(dirty, "new"), "mine");
	const ahead = tree("ahead");
	sh(ahead, "echo 2 > a; git commit -qam mine");
	const env = tree("env");
	writeFileSync(join(env, ".env"), "KEY=other");
	const detached = tree("loose");
	sh(detached, "git checkout -q --detach; echo 3 > a; git commit -qam floating");
	const byHand = tree("by-hand", false);
	const { trees, problems } = await page();
	assert.deepEqual(problems, []);
	const row = (path: string) => trees.find((each) => each.path === path);
	assert.equal(row(byHand), undefined, "one made by hand is not even listed");
	assert.equal(
		trees.some((each) => each.path === main),
		false,
	);
	assert.deepEqual(
		[row(clean)!.safe, row(clean)!.ignoredFolders, row(clean)!.label],
		[true, ["node_modules/"], "Chat clean"],
	);
	assert.deepEqual([row(dirty)!.safe, row(dirty)!.uncommitted], [false, ["new"]]);
	assert.deepEqual([row(ahead)!.safe, row(ahead)!.unpushed.length], [false, 1]);
	assert.deepEqual([row(env)!.safe, row(env)!.ignoredFiles], [false, [".env"]]);
	assert.deepEqual([row(detached)!.safe, row(detached)!.loose.length], [false, 1]);
});

it("removes a safe one and keeps its branch; anything else only once the person was told", async () => {
	const clean = tree("clean");
	const dirty = tree("dirty");
	writeFileSync(join(dirty, "new"), "mine");
	const byHand = tree("by-hand", false);
	const { trees } = await page();
	const row = (path: string) => trees.find((each) => each.path === path)!;
	await remove(row(clean), false);
	assert.ok(!existsSync(clean));
	assert.match(sh(main, "git branch"), /clean/);
	await assert.rejects(remove(row(dirty), false), /errorNotSafe/);
	assert.ok(existsSync(join(dirty, "new")));
	await assert.rejects(remove({ ...row(dirty), path: byHand }, true), /errorGone/);
	await assert.rejects(remove({ ...row(dirty), path: main }, true), /errorGone/);
	assert.ok(existsSync(byHand));
	// Something new since the person looked: they never saw it.
	writeFileSync(join(dirty, "newer"), "also mine");
	await assert.rejects(remove(row(dirty), true), /errorChanged/);
	assert.ok(existsSync(join(dirty, "newer")));
	const again = (await page()).trees.find((each) => each.path === dirty)!;
	await remove(again, true);
	assert.ok(!existsSync(dirty));
});

it("isn't safe while a chat that isn't archived works there", async () => {
	const path = tree("used");
	const session = await (await t.client(owner, context)).root(async (ctx) => {
		const place = await ctx.get(Workspace, { workspace: project });
		const input = { location: { kind: "folder", location: { machine, folder: ids.folder(path) } } };
		const made = await place.makeWorkspace!({ kind: SessionWorkspace.name, name: "Mine", input }, ctx);
		return sessionOf(made.workspace);
	}, context);
	const [row] = (await page()).trees;
	assert.deepEqual([row!.safe, row!.chats.map(({ session, name }) => [session, name])], [false, [[session, "Mine"]]]);
	await assert.rejects(remove(row!, false), /errorNotSafe/);
	assert.ok(existsSync(path));
});

it("reopens the moved page instead of creating another one in Global", async () => {
	const client = await t.client(owner, context);
	const open = () => client.root(async (ctx) => (await ctx.get(Cleanup, {})).page({}, ctx), context);
	const first = await open();
	await client.root(
		async (ctx) =>
			(await ctx.get(Workspace, { workspace: project })).moveThing!(
				{ from: first.workspace, thing: first.page },
				ctx,
			),
		context,
	);
	assert.deepEqual(await open(), { workspace: project, page: first.page });
});
