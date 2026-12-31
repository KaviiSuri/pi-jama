import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { Inspect } from "../contract.ts";
import { created } from "../created.ts";
import { guardedPage } from "../revision.ts";

it("keys successful create retries by PR, never by a push, listing or pasted URL", () => {
	const url = "https://github.com/Org/Repo/pull/12";
	const bash = (command: string, output = url) => created({ name: "bash", arguments: { command } }, { output });
	const first = bash("gh pr create --fill");
	assert.equal(first?.key, "inspect:https://github.com/org/repo/pull/12");
	assert.equal(
		created({ name: "create_pull_request", arguments: {} }, { output: url.toLowerCase() })?.key,
		first?.key,
	);
	for (const command of ["gh pr list", "git push", "gh pr view", "gh pr create; gh pr list", `echo ${url}`])
		assert.equal(bash(command), undefined);
	assert.equal(bash("gh pr create", `${url}\n${url}3`), undefined);
	assert.equal(
		created({ name: "bash", arguments: { command: "gh pr create" } }, { output: url, isError: true }),
		undefined,
	);
	assert.equal(
		created({ name: "create_pull_request", arguments: {} }, { output: `${url} also see ${url}3` }),
		undefined,
	);
	assert.notEqual(checkValue(Inspect.answer, { land: true }), undefined);
});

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
