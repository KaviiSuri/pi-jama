import { test } from "node:test";
import assert from "node:assert/strict";
import { stats, calendar } from "../activity.ts";
test("history spans year boundary, keeps yesterday alive, ignores repeats and future", () => {
	const dates = ["2025-12-31", "2026-01-01", "2026-01-01", "2026-03-01"];
	assert.deepEqual(stats(dates, "2026-01-02"), {
		best: 2,
		current: 2,
		total: 2,
		month: 1,
	});
	assert.equal(stats(dates, "2026-01-03").current, 0);
	assert.equal(stats([], "2026-01-03").best, 0);
	assert.ok(calendar("2024-02-01").includes("2024-02-29"));
});
