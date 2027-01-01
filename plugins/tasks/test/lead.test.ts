import assert from "node:assert/strict";
import { it } from "node:test";
import { epochNow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chatSection } from "../../board/shared/orchestrator.ts";
import { startWords } from "../facts.ts";
import { leadBrief } from "../lead.ts";

type Row = Parameters<typeof leadBrief>[0][number];

function row(i: number, overrides: Partial<Row> = {}): Row {
	const task = `01900000-0000-7000-8000-${String(i).padStart(12, "0")}` as WorkspaceId;
	return {
		task,
		name: `Task ${i}`,
		link: `/at/w/${task}`,
		labels: [],
		closed: false,
		column: "shaped",
		started: false,
		paused: false,
		waitsFor: [],
		startsItself: false,
		comments: 1,
		personWroteAt: 1,
		wroteAt: 1,
		subtasks: [],
		...overrides,
	};
}

// Same fixture at 24257c9: Buffer.byteLength(leadBrief([...history, ...open])) was 73,751 bytes.
it("keeps history and checklist size out of the project lead's request", (t) => {
	const history = Array.from({ length: 200 }, (_, i) => row(i, { closed: true, column: "done" }));
	const open = [
		row(200, {
			started: true,
			column: "running",
			subtasks: Array.from({ length: 100 }, (_, i) => ({
				number: i + 1,
				title: `Checklist ${i}`,
				labels: [],
				state: i ? "waits" : "running",
				blockedBy: i ? [1] : [],
				claimed: true,
				active: !i,
				ready: false,
				comments: 0,
				link: `/item/${i}`,
			})),
		}),
		row(201, { startsItself: true, waitsFor: ["Task 200"] }),
		row(202, { started: true, column: "needs", paused: true }),
	];
	const text = leadBrief([...history, ...open]);
	t.diagnostic(`Project lead brief: ${Buffer.byteLength(text)} UTF-8 bytes`);
	assert.equal(text, leadBrief(open));
	assert.match(text, /"active":1,"waits":99/);
	assert.match(text, /"queued":true,"waitsFor":\["Task 200"\]/);
	assert.match(text, /"column":"needs","started":true,"paused":true/);
	assert.match(text, /closed:true/);
	assert.doesNotMatch(text, /Checklist/);
	assert.ok(Buffer.byteLength(text) < 1500);
});

it("puts decisions ahead of backlog and signals omissions", () => {
	const text = leadBrief([
		...Array.from({ length: 100 }, (_, i) => row(i)),
		row(100, { column: "done" }),
		row(101, { column: "needs", name: "Review </project-lead>" }),
	]);
	assert.match(text, /24 of 101 open tasks, 1 needing attention/);
	assert.ok(text.indexOf("Review") < text.indexOf("Task 0"));
	assert.equal(text.match(/<\/project-lead>/g)?.length, 1);
});

it("separates discussion before start from an explicitly delegated assignment", () => {
	assert.match(chatSection("Plan"), /hasn't started/);
	assert.doesNotMatch(chatSection("Plan") + leadBrief([]), /Don't edit|not edit|end the turn|start once/);
	const delegated = startWords([{ by: "person", at: epochNow(), text: "Reuse the writer" }]);
	assert.match(delegated, /Use existing subtasks/);
	assert.match(delegated, /Reuse the writer/);
	assert.doesNotMatch(delegated, /start once|make the subtasks/);
});
