import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { Ask } from "../../inbox/contract.ts";
import { Desk, DeskV1, DeskV3, NO_DESK, Review, Trouble } from "../contract.ts";

it("preserves legacy desks and versions both changed request forms", () => {
	const ask = { question: "Which light?" };
	const desk = { card: "one", ...NO_DESK, ask };
	assert.equal(checkValue(DeskV1, desk), undefined);
	assert.equal(checkValue(Desk, desk), undefined);
	assert.notEqual(checkValue(DeskV1, { ...desk, offeredReview: "new" }), undefined);
	assert.equal(checkValue(Desk, { ...desk, offeredReview: "new" }), undefined);
	assert.notEqual(
		checkValue(DeskV1, { ...desk, ask: { ...ask, artifact: { document: "doc", evidence: "test" } } }),
		undefined,
	);
	assert.deepEqual(Ask.inputAt(ask, 1), ask);
	assert.deepEqual(Ask.answerAt({ text: "Blue" }, 1), { text: "Blue" });
	assert.deepEqual(Trouble.answerAt({ again: true }, 1), { again: true });
	assert.equal(Ask.version, 2);
	assert.equal(Trouble.version, 2);
});

it("keeps long v1 request identities intact when reading old desks", () => {
	const legacy = { card: "one", ...NO_DESK, about: "ask:" + JSON.stringify({ more: "a".repeat(1000) }) };
	assert.notEqual(checkValue(DeskV1, legacy), undefined);
	assert.equal(checkValue(Desk, legacy), undefined);
});

it("keeps existing review answers and unpinned requests usable", () => {
	const desk = { card: "one", ...NO_DESK, offeredReview: "offer" };
	assert.equal(checkValue(Desk, desk), undefined);
	assert.notEqual(checkValue(DeskV3, { ...desk, offeredBase: "base" }), undefined);
	const old = {
		board: "board",
		card: "one",
		title: "Card",
		place: "project",
		pr: "https://github.com/o/r/pull/1",
		changed: "Did it",
		tests: "",
		checks: "none",
		lead: "",
		more: "",
	};
	assert.deepEqual(Review.inputAt(old, 1), old);
	assert.deepEqual(Review.answerAt({ land: true }, 1), { land: true });
});
