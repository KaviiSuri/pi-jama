import test from "node:test";
import assert from "node:assert/strict";
import {
	mkdir,
	mkdtemp,
	rm,
	writeFile,
	readFile,
	symlink,
	readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realpath } from "node:fs/promises";
import { notes } from "../notes.ts";
test("Only explicit entries append. Separate captures, stale reads, unsafe names and links", async (t) => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "cave-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	const section = "Morning Pages",
		day = "2026-01-01";
	const a = { section, day };
	const vault = notes(root);
	for (const folder of [section, "Scratch"]) await mkdir(join(root, folder));
	assert.deepEqual(await vault.read(a), { text: "", days: [] });
	assert.deepEqual(await readdir(join(root, section)), []);
	const path = join(root, section, day + ".md");
	const base = "existing\r\ntext";
	await writeFile(path, base);
	const args = { ...a, base, entry: "Entry ✍️" };
	const result = await vault.append(args);
	assert.equal(result, base + "\n\nEntry ✍️\n");
	await assert.rejects(vault.append(args));
	assert.equal(await readFile(path, "utf8"), result);
	await vault.append({ ...args, section: "Scratch", base: "" });
	assert.deepEqual((await vault.read({ ...a, section: "Scratch" })).days, [
		day,
	]);
	assert.equal((await vault.read(a)).text, result);
	for (const bad of [
		{ day: "2026-02-31" },
		{ section: ".." },
		{ day: "../../test" },
	])
		await assert.rejects(vault.read({ ...a, ...bad }));
	await symlink(path, join(root, section, "2026-01-02.md"));
	await assert.rejects(vault.read({ ...a, day: "2026-01-02" }));
});
test("read-only wiki: nested pages, no traversal or links", async (t) => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "cave-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	const api = notes(root);
	await mkdir(join(root, "wiki/ideas"), { recursive: true });
	await writeFile(join(root, "wiki/ideas/Test.md"), "[[2026-01-01]]");
	await symlink(join(root, "wiki/ideas/Test.md"), join(root, "wiki/link.md"));
	assert.deepEqual(await api.wiki({ path: "ideas/Test" }), {
		paths: ["ideas/Test"],
		edges: [],
		text: "[[2026-01-01]]",
	});
	await assert.rejects(api.wiki({ path: "../outside" }));
	await assert.rejects(api.wiki({ path: "link" }));
});
test("graph resolves aliases, dates and anchors without exposing note bodies or phantom links", async (t) => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "cave-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	const api = notes(root);
	await mkdir(join(root, "wiki/ideas"), { recursive: true });
	await mkdir(join(root, "Morning Pages"));
	await writeFile(join(root, "Morning Pages/2026-01-01.md"), "private");
	await writeFile(join(root, "wiki/ideas/Boat.md"), "[[2026-01-01]]");
	await writeFile(
		join(root, "wiki/index.md"),
		"[[Boat#A|alias]] [[wiki/ideas/Boat.md]] `[[2026-01-01]]` [[missing]]",
	);
	assert.deepEqual((await api.wiki({ path: "" })).edges, [
		{ from: "ideas/Boat", to: "Morning Pages/2026-01-01" },
		{ from: "index", to: "ideas/Boat" },
	]);
});
