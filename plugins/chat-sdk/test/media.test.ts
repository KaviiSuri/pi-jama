import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { download, failed, MAX_BYTES, mediaOf, tooLarge, unsupported } from "../media.ts";
import { Telegram } from "../telegram.ts";
import { attach } from "../uploads.ts";

const media = { label: "report.txt", id: "document", voice: false, size: undefined };
const message = {
	message_id: 1,
	date: 1700000000,
	chat: { type: "private" as const, id: 3 },
	from: { id: 3, is_bot: false, first_name: "A" },
};
it("strips both path styles, ignores caption commands and rejects oversized or unsupported media before getFile", () => {
	const tg = new Telegram(async () => "", new AbortController().signal);
	const dm = tg.dm({
		update_id: 1,
		message: { ...message, document: { file_id: media.id, file_name: "../../dir\\report.txt" }, caption: "/new" },
	});
	assert.deepEqual(dm?.media, media);
	assert.equal(dm?.text, "");
	assert.equal(dm?.caption, "/new");
	assert.equal(mediaOf({ ...message, document: { file_id: "doc", file_size: MAX_BYTES + 1 } }), tooLarge);
	assert.equal(mediaOf({ ...message, voice: { file_id: "bad", mime_type: "audio/mpeg" } }), unsupported);
});
it("bounds the streamed payload without trusting content-length and rejects truncated files and fake voice", async () => {
	let cancelled = false;
	const stream = new ReadableStream({
		start(c) {
			c.enqueue(new Uint8Array(MAX_BYTES));
			c.enqueue(new Uint8Array(1));
		},
		cancel() {
			cancelled = true;
		},
	});
	assert.equal(await download(new Response(stream, { headers: { "content-length": "1" } }), media), tooLarge);
	assert.ok(cancelled);
	assert.equal(await download(new Response("short"), media, 50), failed);
	assert.equal(await download(new Response("wrong format"), { ...media, voice: true }), unsupported);
});
it("never follows unsafe file paths or leaks a bot URL on failed download", async (t) => {
	const tg = new Telegram(async () => "test-only", new AbortController().signal);
	let gets = 0;
	let path = "../file";
	let redirect: RequestRedirect | undefined;
	t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
		if (url.endsWith("/getFile")) return Response.json({ ok: true, result: { file_path: path } });
		gets++;
		redirect = options.redirect;
		throw new Error(url);
	});
	for (path of ["../file", "https://example.invalid/file", "files/%2e%2e", "file?token"])
		assert.equal(await tg.attachment(media), failed);
	assert.equal(gets, 0);
	path = "documents/file_23.txt";
	assert.equal(await tg.attachment(media), failed);
	assert.equal(gets, 1);
	assert.equal(redirect, "error");
});
it("publishes once per session, refuses collisions and symlinks, and removes staging files on failure", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "telegram-uploads-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const one = "one" as WorkspaceId;
	const two = "two" as WorkspaceId;
	const put = (session: WorkspaceId, data: string, label = media.label) =>
		attach(root, session, "same-id", label, Buffer.from(data));
	const path = await put(one, "first");
	assert.equal(await put(one, "first"), path);
	await assert.rejects(put(one, "other"));
	await assert.rejects(put(one, "bad", "../escape"));
	await assert.rejects(put("../outside" as WorkspaceId, "bad"));
	await symlink(join(root, one), join(root, "alias"), "dir");
	await assert.rejects(put("alias" as WorkspaceId, "bad"));
	const second = await put(two, "second");
	assert.notEqual(path, second);
	assert.equal(await readFile(path, "utf8"), "first");
	assert.equal(await readFile(second, "utf8"), "second");
	assert.equal((await readdir(join(root, one))).length, 1);
});
