import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { preview, search } from "./catalog.ts";

const manifest = "---\nname: sample\ndescription: Demo\n---\nHello\n";
async function fixture(t: TestContext) {
	const dir = await mkdtemp(join(tmpdir(), "catalog-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await writeFile(join(dir, "SKILL.md"), manifest);
	return dir;
}

test("local snapshots include nested files without running them and change revision on edit", async (t) => {
	const dir = await fixture(t);
	await mkdir(join(dir, "scripts"));
	const script = 'throw new Error("must not run");';
	const path = join(dir, "scripts", "example.js");
	await writeFile(path, script);
	const first = await preview(dir, "");
	assert.equal(first.name, "sample");
	assert.deepEqual(first.files, [
		{ path: "SKILL.md", text: manifest },
		{ path: "scripts/example.js", text: script },
	]);
	assert.deepEqual(await preview(dir, "sample"), first);
	await writeFile(path, "changed");
	assert.notEqual((await preview(dir, "sample")).revision, first.revision);
	await assert.rejects(preview(dir, "wrong"), /mismatched/);
});

test("rejects links, binary data and oversized files instead of silently omitting them", async (t) => {
	const dir = await fixture(t);
	const path = join(dir, "support");
	await symlink(dir, path);
	await assert.rejects(preview(path, ""), /link/i);
	await assert.rejects(preview(join(path, "child"), ""), /link/i);
	await assert.rejects(preview(dir, ""), /link/i);
	await rm(path);
	await link(join(dir, "SKILL.md"), path);
	await assert.rejects(preview(dir, ""), /link/i);
	await rm(path);
	for (const data of [Buffer.from([255]), Buffer.alloc(9000, "a").fill(0, 8999)]) {
		await writeFile(path, data);
		await assert.rejects(preview(dir, ""), /binary/i);
	}
	await writeFile(path, Buffer.alloc(1024 * 1024 + 1));
	await assert.rejects(preview(dir, ""), /size limit/);
});

test("rejects untrusted hosts, traversal and relative paths", async () => {
	for (const source of ["https://github.com.evil.com/a/b", "file:///tmp", "../relative", "a/..", "a/b?evil"])
		await assert.rejects(preview(source, "sample"), /GitHub/);
	await assert.rejects(preview("a/b", "../bad"), /name/);
});

test("search sends the query as data and only offers previewable GitHub hits", async (t) => {
	const hit = { name: "sample", source: "org/repo", installs: 12 };
	t.mock.method(globalThis, "fetch", async (url: string) => {
		assert.equal(new URL(url).searchParams.get("q"), "foo & bar");
		return Response.json({ skills: [{ ...hit, id: "ignored" }, { ...hit, source: "example.org" }, null] });
	});
	assert.deepEqual(await search("foo & bar"), [hit]);
});

test("GitHub URL resolves a differently named folder and pins every file to one commit", async (t) => {
	const sha = "a".repeat(40);
	const support = { path: "skills/dir/docs/a b.md", mode: "100644", size: 2 };
	const tree = [
		{ path: "skills/dir/SKILL.md", mode: "100644", size: manifest.length },
		support,
		{ path: "other/secret", mode: "120000" },
	];
	t.mock.method(globalThis, "fetch", async (url: string) => {
		const api = "https://api.github.com/repos/org/repo";
		const raw = `https://raw.githubusercontent.com/org/repo/${sha}/skills/dir`;
		if (url === `${api}/commits/HEAD`) return new Response(sha);
		if (url === `${api}/git/trees/${sha}?recursive=1`) return Response.json({ tree });
		if (url === `${raw}/SKILL.md`) return new Response(manifest);
		assert.equal(url, `${raw}/docs/a%20b.md`);
		return new Response("ok");
	});
	assert.deepEqual(await preview("https://github.com/org/repo.git", "sample"), {
		source: "org/repo",
		revision: sha,
		name: "sample",
		files: [
			{ path: "SKILL.md", text: manifest },
			{ path: "docs/a b.md", text: "ok" },
		],
	});
	for (const host of ["skills.sh", "www.skills.sh"]) {
		const page = await preview(`https://${host}/org/repo/sample`, "");
		assert.equal(page.name, "sample");
		assert.equal(page.source, "org/repo");
	}
	support.mode = "120000";
	await assert.rejects(preview("org/repo", "sample"), /Links/);
	support.mode = "100644";
	support.path = "skills/dir/../outside";
	await assert.rejects(preview("org/repo", "sample"), /Unsafe/);
});

test("live skills.sh search and GitHub snapshot", { skip: process.env.SKILLS_LIVE !== "1" }, async () => {
	const hit = (await search("find-skills")).find(
		(row) => row.source === "vercel-labs/skills" && row.name === "find-skills",
	);
	assert.ok(hit && hit.installs > 0);
	const snapshot = await preview(hit.source, hit.name);
	assert.match(snapshot.revision, /^[0-9a-f]{40}$/);
	assert.ok(snapshot.files.some((file) => file.path === "SKILL.md" && file.text.includes("find-skills")));
});
