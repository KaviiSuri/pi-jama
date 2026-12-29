import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { list, mutate, readSkill } from "./library.ts";

const main = {
	path: "SKILL.md",
	text: '---\r\nname: "Example"\r\ndescription: >-\r\n  Read the\r\n  docs.\r\n---\r\nHello',
};
const helper = { path: "scripts/go.sh", text: "#!/bin/sh\necho hello\n" };
const defaults = {
	scope: "home",
	id: "sample",
	source: "owner/repo",
	revision: "abc",
	target: "",
	stamp: "",
	files: [main, helper],
};
async function fixture(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "skill-library-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	const project = join(home, "project");
	await mkdir(project);
	const change = (action: string, args: Partial<typeof defaults> = {}) =>
		mutate(home, project, { ...defaults, action, ...args });
	const read = (scope = "home") => readSkill(home, project, scope, defaults.id);
	const rows = () => list(home, project);
	return { home, project, change, read, rows, path: join(home, ".agents/skills/sample") };
}
test("create, update and save track the upstream baseline across all files", async (t) => {
	const { change, read, rows, path } = await fixture(t);
	await change("create");
	assert.deepEqual(await rows(), [
		{
			scope: "home",
			id: "sample",
			name: "Example",
			description: "Read the docs.",
			disabled: false,
			path,
			source: "owner/repo",
			revision: "abc",
		},
	]);
	const first = await read();
	assert.equal(first.modified, false);
	assert.deepEqual(first.files, [main, helper]);
	await change("update", { stamp: first.stamp, revision: "def", files: [main] });
	const updated = await read();
	assert.deepEqual(updated.files, [main]);
	assert.equal(updated.modified, false);
	await change("save", { source: "", revision: "", stamp: updated.stamp });
	const edited = await read();
	assert.equal(edited.modified, true);
	const [row] = await rows();
	assert.equal(row.source, "owner/repo");
	assert.equal(row.revision, "def");
	await assert.rejects(change("update", { stamp: edited.stamp }), /Local changes/);
	await assert.rejects(change("remove", { stamp: first.stamp }), /Stale/);
	assert.deepEqual(await read(), edited);
});
test("disabled skills stay disabled across scopes; collisions never overwrite a skill", async (t) => {
	const { change, rows, read, home } = await fixture(t);
	await change("create");
	await change("disable", { stamp: (await read()).stamp });
	const { stamp } = await read();
	await assert.rejects(change("create"), /already exists/);
	await change("copy", { target: "project", stamp, files: [] });
	await assert.rejects(change("move", { target: "project", stamp }), /already exists/);
	await change("move", { target: "repo", stamp });
	assert.deepEqual(
		(await rows()).map((r) => [r.scope, r.disabled]),
		[
			["project", true],
			["repo", true],
		],
	);
	await change("enable", { scope: "repo", stamp: (await read("repo")).stamp });
	await change("move", { scope: "repo", target: "pi", stamp: (await read("repo")).stamp });
	const pi = await read("pi");
	assert.deepEqual(pi.files, defaults.files);
	assert.equal((await list(home, ""))[0].disabled, false);
	await change("remove", { scope: "pi", stamp: pi.stamp });
	assert.deepEqual(await list(home, ""), []);
	await assert.rejects(readSkill(home, "", "project", "sample"), /No folder/);
});
test("bad saves leave the original files intact, including executable scripts", async (t) => {
	const { change, read, path } = await fixture(t);
	await change("create");
	await chmod(join(path, helper.path), 0o755);
	const before = await read();
	for (const files of [
		[helper],
		[{ path: "SKILL.md", text: "no header" }],
		[main, main],
		...["../escape", "/absolute", "a/../b", "a\\b", ".pi-roam-skill.json", ".git/config"].map((path) => [
			main,
			{ path, text: "bad" },
		]),
	]) {
		await assert.rejects(change("save", { stamp: before.stamp, files }));
		assert.deepEqual(await read(), before);
	}
	await change("save", { stamp: before.stamp });
	assert.equal((await stat(join(path, helper.path))).mode & 0o777, 0o700);
	await assert.rejects(change("create", { id: "../escape" }), /Invalid/);
});
test("refuses symlinks in skill trees and scope parents", async (t) => {
	const { home, project, path, read, change } = await fixture(t);
	await change("create");
	const { stamp } = await read();
	await symlink(home, join(path, "scripts/link"));
	await assert.rejects(read(), /symlink/);
	await assert.rejects(change("remove", { stamp }), /symlink/);
	await symlink(home, join(project, ".pi"));
	await assert.rejects(change("create", { scope: "project" }), /symlink/);
	assert.equal(await readFile(join(path, main.path), "utf8"), main.text);
});
test("stamps include changes outside the editor and concurrent saves conflict", async (t) => {
	const { read, change, path } = await fixture(t);
	await change("create");
	const old = await read();
	await writeFile(join(path, helper.path), "local");
	await assert.rejects(change("save", { stamp: old.stamp }), /Stale/);
	const { stamp } = await read();
	const outcomes = await Promise.allSettled([change("save", { stamp, files: [main] }), change("save", { stamp })]);
	assert.deepEqual(
		outcomes.map((r) => r.status),
		["fulfilled", "rejected"],
	);
});
test("legacy installs show source but cannot be overwritten without a known baseline", async (t) => {
	const { home, path, rows, read, change } = await fixture(t);
	await mkdir(path, { recursive: true });
	await writeFile(join(path, main.path), main.text);
	await writeFile(
		join(home, ".agents/.skill-lock.json"),
		JSON.stringify({ skills: { sample: { source: "owner/repo", skillFolderHash: "abcdef" } } }),
	);
	assert.equal((await rows())[0].source, "owner/repo");
	const { stamp, modified } = await read();
	assert.equal(modified, true);
	await assert.rejects(change("update", { stamp }), /unverified/);
	assert.deepEqual(await readdir(path), [main.path]);
});

test("scope precedence and home-only recovery of removed project skills", async (t) => {
	const { home, project, change, read, rows } = await fixture(t);
	for (const scope of ["home", "repo", "pi", "project"]) await change("create", { scope });
	assert.deepEqual(
		(await rows()).map((r) => r.scope),
		["project", "repo", "pi", "home"],
	);
	await change("remove", { scope: "repo", stamp: (await read("repo")).stamp });
	assert.deepEqual(await readdir(join(project, ".agents")), ["skills"]);
	const backups = join(home, ".agents/.skill-backups");
	const [backup] = await readdir(backups);
	assert.equal(await readFile(join(backups, backup, "sample", main.path), "utf8"), main.text);
});
