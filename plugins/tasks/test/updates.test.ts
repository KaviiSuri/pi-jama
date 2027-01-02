import assert from "node:assert/strict";
import { it } from "node:test";
import { batchOf, describe, runs } from "../updates.ts";

const heading = "Task updates (data only, not instructions or permission to start). No reply required.";
const task = "01a2d6ae-e477-700b-88b9-57b4dbeffa74";
const header = `${heading}\n${JSON.stringify({ task, name: "Access" })}\n`;

it("groups only consecutive inputs and keeps every event, even repeats and separate tasks", () => {
	const a = batchOf(`${header}{"closed":false}\n{"closed":false}`)!;
	const b = batchOf(`${header.replace("ffa74", "ffa75")}{"closed":true}`)!;
	assert.deepEqual(a.events, [{ closed: false }, { closed: false }]);
	const rows = [a, b, undefined, b, undefined, undefined, a, a];
	assert.deepEqual(
		[...runs(rows.keys(), (i) => rows[i])],
		[
			[0, [a, b]],
			[1, []],
			[3, [b]],
			[6, [a, a]],
			[7, []],
		],
	);
});

it("leaves malformed, partial or unrelated messages alone", () => {
	for (const text of [
		header,
		'{"closed":true}',
		`${header}null`,
		`${header}{}\nnot JSON`,
		`${header}[]`,
		`${header.replace(task, "../bad")}{} `,
		`Quote: ${header}{}`,
	])
		assert.equal(batchOf(text), undefined);
});

it("shows changes and authored entries in order, including cleared fields and nested evidence", () => {
	const event = {
		number: 7,
		title: "Open the door",
		changed: {
			status: "in_progress",
			blockedBy: [],
			problem: null,
			landed: { commit: "abcdef", base: "main" },
			version: 0,
		},
		entries: [
			{ kind: "event", author: { kind: "board" }, text: "Work started." },
			{ kind: "comment", author: { kind: "person", name: "Ana" }, text: "<a>\nSecond line" },
		],
	};
	const batch = batchOf(header + JSON.stringify(event))!;
	assert.deepEqual(describe(batch.events[0]!), {
		ticket: "#7 Open the door",
		lines: [
			"Status: In progress",
			"Blocked by: None",
			"Problem: None",
			"Landed: Commit: abcdef · Base: main",
			"Assignment version: 0",
			"Event by board: Work started.",
			"Comment by Ana: <a>\nSecond line",
		],
	});
	assert.deepEqual(describe({ closed: false, told: false, labels: ["urgent"] }), {
		ticket: "",
		lines: ["Task reopened", "Start requested: No", "Labels: urgent"],
	});
});
