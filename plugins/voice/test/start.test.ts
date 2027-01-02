// Voice mode begun on the start page (`start.ts`): its composer takes the first words only, and the engine goes over to the
// session they made, never to another one opened meanwhile.

import assert from "node:assert/strict";
import { it } from "node:test";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { type Moving, matchingPrompt, moveIn, moveOut, movingNow, StartChat } from "../start.ts";

const view = (...said: { role: string; text: string }[]) =>
	({
		entries: said.map(({ role, text }, id) => ({
			id,
			kind: INPUT_ENTRY,
			data: { author: { kind: "person", person: "me" } },
			model: [
				{
					role,
					content: [
						{ type: "text", text: "sender metadata" },
						{ type: "text", text },
					],
				},
			],
		})),
		docs: {},
	}) as unknown as ConversationView;

it("hands the first words to the composer; what follows waits for the session", async () => {
	const sent: string[] = [];
	const start = new StartChat((text) => sent.push(text));
	await start.chat?.send("Hello there.", "1");
	assert.deepEqual([sent, start.text, start.chat], [["Hello there."], "Hello there.", undefined]);
});

it("waits for the matching first input and ignores sender metadata, other authors and old conversation windows", () => {
	const words = 'Say "hi" to Anna.';
	const ours = view({ role: "user", text: words }, { role: "assistant", text: "Hi." });
	assert.equal(matchingPrompt(view(), "me", words), undefined);
	assert.equal(matchingPrompt(ours, "me", words), true);
	assert.equal(matchingPrompt(ours, "me", "Anna"), false);
	assert.equal(matchingPrompt(ours, "me", "Anna", true), true);
	assert.equal(matchingPrompt(ours, "me", "sender metadata"), false);
	assert.equal(matchingPrompt(ours, "other", words), false);
	assert.equal(matchingPrompt({ ...ours, before: 5 as never }, "me", words), false);
	assert.equal(
		matchingPrompt(view({ role: "user", text: "other" }, { role: "user", text: words }), "me", words),
		false,
	);
});

it("only the current handoff can be claimed, and a timeout stops unclaimed capture", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let stops = 0;
	const pending = {
		engine: {
			stop() {
				stops++;
			},
		},
	} as unknown as Moving;
	moveOut(pending);
	assert.equal(moveIn({ ...pending }), false);
	assert.equal(moveIn(pending), true);
	assert.equal(moveIn(pending), false);
	t.mock.timers.tick(20001);
	assert.equal(stops, 0);
	moveOut(pending);
	t.mock.timers.tick(20001);
	assert.equal(stops, 1);
	assert.equal(movingNow(), undefined);
});
