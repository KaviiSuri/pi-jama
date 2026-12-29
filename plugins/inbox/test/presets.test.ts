import assert from "node:assert/strict";
import { it } from "node:test";
import { choices, customWake, defaults, pickWake, resolveWake, validPreset } from "../presets.ts";

const monday = new Date(2026, 0, 5, 17, 20).getTime();
it("sorts wake times, omits elapsed choices and skips to next week's Monday", () => {
	const menu = choices(defaults, monday);
	assert.deepEqual(
		menu.map((c) => c.until),
		[
			new Date(2026, 0, 5, 17, 50),
			new Date(2026, 0, 5, 18),
			new Date(2026, 0, 5, 18, 20),
			new Date(2026, 0, 6, 9),
			new Date(2026, 0, 12, 9),
		].map((date) => date.getTime()),
	);
	assert.equal(choices(defaults, monday + 40 * 60000).length, 4);
});
it("rechecks at selection and doesn't move tomorrow after midnight", () => {
	const [relative, evening, , tomorrow] = choices(defaults, monday);
	assert.ok(relative && evening && tomorrow);
	const midnight = new Date(2026, 0, 6).getTime();
	assert.equal(pickWake(relative, midnight), midnight + 30 * 60000);
	assert.equal(pickWake(evening, midnight), undefined);
	assert.equal(pickWake(tomorrow, midnight), tomorrow.until);
});
it("validates custom times and stored presets", () => {
	assert.equal(customWake("2026-01-05T17:20", monday), undefined);
	assert.equal(customWake("2026-01-05T17:21", monday), monday + 60000);
	assert.equal(customWake("2026-02-30T12:30", monday), undefined);
	assert.equal(validPreset({ name: "Bad", when: "today", time: "24:00" }), false);
	assert.equal(validPreset({ name: "Bad", when: "in", minutes: -1 }), false);
});
it("uses local wall time across DST and rejects missing times", () => {
	const previous = process.env.TZ;
	try {
		process.env.TZ = "America/New_York";
		const now = new Date(2026, 2, 7, 9).getTime();
		assert.equal(resolveWake({ name: "Morning", when: "tomorrow", time: "09:00" }, now), now + 23 * 3600000);
		assert.equal(customWake("2026-03-08T02:30", now), undefined);
	} finally {
		if (previous === undefined) delete process.env.TZ;
		else process.env.TZ = previous;
	}
});
