import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { AskInput, faultOf } from "../contract.ts";

it("takes a short question and refuses one that says its options twice", () => {
	const good = { question: "Keep a backup when clearing?", options: ["Yes", "No, just clear"], recommended: 0 };
	assert.equal(checkValue(AskInput, good), undefined);
	assert.equal(faultOf(good), undefined);
	assert.match(faultOf({ ...good, question: "Yes, or no, just clear?" }) ?? "", /again/);
	assert.match(faultOf({ ...good, more: "- **Yes**: safe\n- No, just clear: fast" }) ?? "", /again/);
	assert.match(faultOf({ question: "Which?", options: ["A thing", "B thing"] }) ?? "", /recommend/);
	assert.match(faultOf({ ...good, question: "One\ntwo" }) ?? "", /one line/);
	assert.notEqual(checkValue(AskInput, { ...good, question: "x".repeat(161) }), undefined);
	assert.notEqual(checkValue(AskInput, { ...good, options: ["a", "b", "c", "d", "e"] }), undefined);
});

it("rejects web links and incomplete tests without changing legacy questions", () => {
	const question = "What appeared?";
	assert.equal(faultOf({ question }), undefined);
	assert.notEqual(
		faultOf({ question, artifact: { document: "https://example.org/" as never, evidence: "Verified" } }),
		undefined,
	);
	assert.notEqual(
		checkValue(AskInput, { question, artifact: { document: "doc", evidence: "Verified", test: { steps: [] } } }),
		undefined,
	);
});
