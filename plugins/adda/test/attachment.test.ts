import assert from "node:assert/strict";
import { it } from "node:test";
import { attachmentLimit, basename } from "../attachment.ts";
import { prepare } from "../attachment-store.ts";

it("uses only a bounded printable leaf for labels and downloads", () => {
	for (const path of [
		"C:\\Users\\Ann\\foo.txt",
		"/Users/Ann/foo.txt",
		"..\\private/foo.txt",
		"dir／foo.txt",
		"dir＼foo.txt",
		"f\u202eoo.\u2066t\u0000xt\n",
	])
		assert.equal(basename(path), "foo.txt");
	for (const path of ["..", "/", "aux.txt", "con", "\u202E", "... "]) assert.equal(basename(path), "attachment.bin");
	assert.equal(basename(" résumé 📎.pdf "), "résumé 📎.pdf");
	assert.equal(basename("📎".repeat(200)), "📎".repeat(60));
});
it("computes size and retry identity from actual content and sanitized name", () => {
	const file = { name: "private/notes.txt", data: Uint8Array.of(1, 2, 3) };
	const prepared = prepare(file);
	assert.deepEqual(prepared.attachment, { name: "notes.txt", size: 3 });
	assert.deepEqual(prepared, prepare({ ...file, name: "notes.txt" }));
	assert.notDeepEqual(prepared, prepare({ ...file, name: "other.txt" }));
	assert.notDeepEqual(prepared, prepare({ ...file, data: Uint8Array.of(1, 2, 4) }));
	for (const size of [0, attachmentLimit + 1]) assert.throws(() => prepare({ ...file, data: new Uint8Array(size) }));
});
