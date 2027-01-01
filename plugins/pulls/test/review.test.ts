import assert from "node:assert/strict";
import { it } from "node:test";
import { guardedPage } from "../revision.ts";

it("refuses a new head, base or target branch before or during any file page", async () => {
	const original = { head: "abc", base: "123", branch: "main" };
	const page = async () => ["patch"];
	assert.deepEqual(await guardedPage(original, async () => original, page), ["patch"]);
	for (const change of [{ head: "def" }, { base: "456" }, { branch: "release" }]) {
		const changed = { ...original, ...change };
		await assert.rejects(
			guardedPage(
				original,
				async () => changed,
				async () => assert.fail("must not fetch"),
			),
			/changed/,
		);
		let now = original;
		await assert.rejects(
			guardedPage(
				original,
				async () => now,
				async () => {
					now = changed;
					return page();
				},
			),
			/changed/,
		);
	}
	await assert.rejects(
		guardedPage(
			original,
			async () => original,
			async () => {
				throw new Error("offline");
			},
		),
		/offline/,
	);
});
