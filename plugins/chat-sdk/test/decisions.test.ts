import assert from "node:assert/strict";
import { it } from "node:test";
import type { TelegramUpdate } from "@chat-adapter/telegram";
import type { RequestView } from "@earendil-works/pi-roam/v1";
import { Ask } from "../../inbox/contract.ts";
import { present, selection } from "../decisions.ts";
import type { Card, Data } from "../store.ts";
import { Telegram } from "../telegram.ts";
import { waitedSpawn } from "../trace-worker.ts";

it("keeps privileged, expired, settled, ambiguous and credential questions in Pi", () => {
	const open = {
		type: Ask.name,
		canAnswer: true,
		available: true,
		rule: { kind: "first" },
		expiresAt: 20,
		input: { question: "Which color?", more: "Never relay details", options: ["Blue", "Red"], recommended: 1 },
	} as unknown as RequestView;
	assert.deepEqual(present(open, 19), { question: "Which color?", options: ["Blue", "Red"] });
	assert.equal(present(open, 20), undefined);
	for (const changes of [
		{ canAnswer: false },
		{ available: false },
		{ youAnswered: true },
		{ youDeclined: true },
		{ type: "pi.things.elevation" },
		{ rule: { kind: "everyone" } },
		{ outcome: { kind: "resolved" } },
		{ input: { question: "What API key?" } },
		{ input: { question: "Which?", options: ["Yes", "YES"], recommended: 0 } },
		{ input: { question: "Which?", options: ["No", "sk-abcdef"], recommended: 1 } },
	])
		assert.equal(present({ ...open, ...changes } as RequestView, 19), undefined);
});
it("requires the paired human, bot, private chat, original card and exact action together", () => {
	const tg = new Telegram(async () => {
		throw new Error("offline");
	}, new AbortController().signal);
	const card = { message: 42, nonce: "one" } as Card;
	const status = { user: "12", bot: "99" } as Data["status"];
	const message = { message_id: 42, chat: { type: "private", id: 12 }, from: { is_bot: true, id: 99 } };
	const callback = { message, from: { id: 12, is_bot: false }, data: "pi:one:1" };
	const choose = (fields: object) =>
		selection(card, ["Red", "Blue"], { callback_query: { ...callback, ...fields } } as TelegramUpdate, tg, status);
	assert.equal(choose({}), "Blue");
	for (const change of [
		{ from: { id: 13, is_bot: false } },
		{ from: { id: 12, is_bot: true } },
		{ data: "pi:two:1" },
		{ data: "pi:one:3" },
		{ inline_message_id: "other" },
		{ message: { ...message, message_id: 43 } },
		{ message: { ...message, chat: { type: "group", id: 12 } } },
		{ message: { ...message, from: { id: 11, is_bot: true } } },
	])
		assert.equal(choose(change), undefined);
});

it("only resumes a completed waited spawn, never an active or already reporting native carrier", () => {
	const input = { to: 42, first: true, waits: { archive: false, reply: false } };
	const state = { status: "terminal", outcome: { status: "completed" } };
	assert.equal(waitedSpawn({ state, input }, 42), true);
	for (const status of ["running", "pending", "sleeping", "waiting", "completing"])
		assert.equal(waitedSpawn({ input, state: { status } }, 42), false);
	for (const change of [
		{ waits: undefined },
		{ waits: { archive: true, reply: false } },
		{ waits: { archive: false, reply: true } },
		{ first: false },
		{ from: 1 },
		{ to: 2 },
	])
		assert.equal(waitedSpawn({ input: { ...input, ...change }, state }, 42), false);
	assert.equal(waitedSpawn({ input, state: { ...state, outcome: { status: "aborted" } } }, 42), false);
});
