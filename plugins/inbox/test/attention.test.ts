import assert from "node:assert/strict";
import { it } from "node:test";
import { Attention, canUndo, type Facts, group, override, reminder, status, wakeOrder } from "../attention.ts";

const chat: Facts = { summary: { answeredAt: 42 }, marks: {}, attention: "none" };
function marked(until: number) {
	return { ...chat, marks: { [Attention.name]: override(chat, until) } };
}
it("restores an already read answer without moving its read watermark", () => {
	const row = marked(0);
	assert.equal(status(row, "idle", 55), "unread");
	assert.equal(status(chat, "idle", 55), "idle");
	assert.equal(reminder({ ...row, summary: { answeredAt: 43 } }), undefined);
});
it("snoozes until the deadline or the next answer, but never masks failures or work", () => {
	const row = marked(99);
	assert.equal(status(row, "idle", 98), "snoozed");
	assert.equal(status(row, "unread", 98), "snoozed");
	assert.equal(status(row, "idle", 99), "unread");
	assert.equal(status({ ...row, summary: { answeredAt: 78 } }, "unread", 98), "unread");
	assert.equal(status(row, "failed", 98), "failed");
	assert.equal(status(row, "working", 98), "working");
});
it("keeps decisions intact and excludes them, failures, snoozes and progress from mark all read", () => {
	const requests = [{ conversation: { session: "a" } }, { conversation: { session: "a" } }, {}];
	const rows = [
		{ row: "a", kind: "unread" },
		{ row: "b", kind: "unread" },
		{ row: "c", kind: "failed" },
		{ row: "d", kind: "working" },
		{ row: "e", kind: "snoozed" },
	] as const;
	const groups = group(rows, requests, (r) => r.kind);
	assert.deepEqual(groups, { unread: [rows[1]], failed: [rows[2]], snoozed: [rows[4]] });
	assert.equal(requests.length, 3);
});
it("surfaces requests and refuses stale snooze undo", () => {
	const row = marked(100);
	const undo = { id: "chat", until: 100, previous: undefined, answerAt: 42 };
	assert.equal(canUndo(row, undo, 90), true);
	for (const changed of [
		marked(101),
		marked(0),
		{ ...row, summary: { answeredAt: 45 } },
		{ ...row, attention: "needs-you" as const },
	])
		assert.equal(canUndo(changed, undo, 90), false);
	assert.equal(canUndo(row, undo, 100), false);
	assert.equal(status({ ...row, attention: "needs-you" }, "unread", 90), "unread");
	const waiting = { ...row, row: "one" };
	const another = { ...marked(95), row: "two" };
	const earlier = { ...marked(92), row: "three" };
	const groups = group([waiting, another, earlier], [{ conversation: { session: "one" } }], (r) =>
		status(r, "idle", 90),
	);
	assert.deepEqual(groups.snoozed.sort(wakeOrder), [earlier, another]);
});
