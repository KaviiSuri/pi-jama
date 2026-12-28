// Run from the board checkout. Store edit positions and inserted lines, not upstream context or deletions.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
const [action, base] = process.argv.slice(2);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).replace(/\n$/, "");
const file = "../edits.json";
if (action === "save") {
	const edits = {};
	const files = git("diff", "--name-only", "--no-renames", "--diff-filter=d", base, "HEAD").split("\n");
	for (const path of files) {
		const diff = git("diff", "--no-renames", "--no-color", "-U0", base, "HEAD", "--", path);
		let hunk;
		edits[path] = [];
		for (const line of diff.split("\n")) {
			const match = /^@@ -(\d+)(?:,(\d+))? \+/.exec(line);
			if (match) {
				const count = Number(match[2] ?? 1);
				hunk = [Number(match[1]) - (count ? 1 : 0), count];
				edits[path].push(hunk);
			} else if (hunk && line.startsWith("+")) hunk.push(line.slice(1));
		}
	}
	writeFileSync(file, JSON.stringify({ tree: git("rev-parse", "HEAD^{tree}"), edits }, null, 2) + "\n");
} else if (action === "apply") {
	const { tree, edits } = JSON.parse(readFileSync(file));
	for (const [path, hunks] of Object.entries(edits)) {
		if (path.startsWith("/") || path.split("/").some((p) => !p || p === ".." || p === ".git")) throw Error(path);
		const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [""];
		for (const [start, count, ...added] of hunks.reverse()) lines.splice(start, count, ...added);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, lines.join("\n"));
	}
	git("add", "-f", "--", ...Object.keys(edits));
	if (git("write-tree") !== tree) throw Error("Rebuilt board differs from the saved tree");
} else throw Error("Expected save or apply");
