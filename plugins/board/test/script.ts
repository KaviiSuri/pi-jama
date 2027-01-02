// What scripted agents do in tests: a turn that runs code with the board's tools at hand.
import { cp, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import type { BoardId } from "../contract.ts";

export const NS = "tools.kavii__board__board__";

/** A turn that runs `code` with `board` and `mine`, the card of the session's worktree. */
export function turnOn(board: BoardId, code: string): string {
	return callAnswer("codemode", {
		code: `const board = ${JSON.stringify(board)};
const all = (await ${NS}cards({ board })).cards;
const cwd = (await tools.bash({ command: "pwd" })).output.trim();
const mine = all.find((c) => c.worktree !== "" && cwd.endsWith(c.worktree.split("/").at(-1)));
${code}`,
	});
}

/** The whole setup without its packages, as a Pi gets it, but for the outside plugins nothing here builds on. */
export async function setupCopy(): Promise<string> {
	const from = fileURLToPath(new URL("../../../", import.meta.url));
	const to = join(await realpath(await mkdtemp(join(tmpdir(), "setup-"))), "setup");
	await cp(from, to, {
		recursive: true,
		filter: (path) =>
			!/\/(node_modules|\.git|local|test|plugins\/(pulls|chat-sdk)|vendor\/(?!worktree)[^/]+)(\/|$)/.test(
				path.slice(from.length - 1),
			),
	});
	return to;
}
