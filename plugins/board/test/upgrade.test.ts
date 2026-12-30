import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { Ask } from "../../inbox/contract.ts";
import { Desk, DeskV1, NO_DESK, Trouble } from "../contract.ts";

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
