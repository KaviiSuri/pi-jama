import { rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { setupCopy } from "../../board/test/script.ts";
export async function fixture(t: TestContext) {
	const setup = await setupCopy();
	t.after(() => rm(dirname(setup), { recursive: true, force: true }));
	// Keep the workspace contract imported by Tasks, not its optional vendor integration.
	const plugins = ["inbox", "board", "tasks", "adda", "adda-tasks"].map((name) => `plugins/${name}`);
	await writeFile(join(setup, "package.json"), JSON.stringify({ name: "setup", type: "module", chord: { plugins } }));
	return setup;
}
