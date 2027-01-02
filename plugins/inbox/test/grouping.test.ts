import assert from "node:assert/strict";
import { it } from "node:test";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Category, type Place, projects } from "../grouping.ts";

function place(workspace: string, name = workspace, kind: string = "task"): Place {
	return { workspace, name, kind, present: true };
}
const project = place("p", "Field", Project.name);
function entry(key: string, category: Category, ...path: Place[]) {
	return { key, category, path: [place("root"), ...path, place(key, "Lead", SessionWorkspace.name)] };
}

it("keeps every decision and distinguishes identical project and board names", () => {
	const board = place("b", "Test / controls");
	const result = projects([
		entry("1", "unread", { ...project, workspace: "q" }),
		entry("2", "waiting", project, board),
		entry("3", "waiting", project, board),
		entry("4", "snoozed", project, { ...board, workspace: "c" }),
		entry("5", "unread", project),
	]);
	assert.deepEqual(
		result.map((g) => [g.id, g.waiting, g.unread, g.snoozed]),
		[
			["p", 2, 1, 1],
			["q", 0, 1, 0],
		],
	);
	assert.deepEqual(
		[...result[0]!.boards.values()].map((b) => [b.name, b.rows.map((r) => r.key)]),
		[
			["Test / controls", ["2", "3"]],
			["Test / controls", ["4"]],
			["", ["5"]],
		],
	);
});
it("keeps unscoped and unavailable requests without disclosing inert names", () => {
	const groups = projects([
		entry("1", "waiting", { ...project, present: false }, place("visible")),
		{ key: "2", category: "waiting", path: [] },
	]);
	assert.equal(groups.length, 1);
	assert.equal(groups[0]?.name, "");
	assert.equal(groups[0]?.waiting, 2);
	assert.deepEqual(
		[...groups[0]!.boards.values()].map((b) => b.name),
		["visible", ""],
	);
});
it("groups a busy inbox without losing a request when one is answered", () => {
	const rows = Array.from({ length: 30 }, (_, i) =>
		entry(String(i), "waiting", { ...project, workspace: String(i % 8) }, place(`test-${i % 8}`)),
	);
	const result = projects(rows.slice(1));
	assert.equal(result.length, 8);
	assert.deepEqual(
		result
			.flatMap((p) => [...p.boards.values()].flatMap((b) => b.rows))
			.map((r) => r.key)
			.sort(),
		rows
			.slice(1)
			.map((r) => r.key)
			.sort(),
	);
});
