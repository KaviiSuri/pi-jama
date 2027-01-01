import assert from "node:assert/strict";
import { it } from "node:test";
import type { TelegramMessage } from "@chat-adapter/telegram";
import { Telegram } from "../telegram.ts";

const token = "1111:fake_transport_fixture";
const message: TelegramMessage = {
	message_id: 7,
	date: 1700000000,
	text: "hello",
	from: { id: 45, first_name: "A", is_bot: false },
	chat: { type: "private", id: 45 },
};
const adapter = () => new Telegram(async () => token, new AbortController().signal);

it("accepts one ordinary human DM, not a group, a topic, a bot or a business chat", () => {
	const tg = adapter();
	const dm = (fields: Partial<TelegramMessage>) => tg.dm({ update_id: 2, message: { ...message, ...fields } });
	assert.equal(dm({})?.user, "45");
	for (const fields of [
		{ chat: { id: 45, type: "group" } },
		{ chat: { id: 46, type: "private" } },
		{ message_thread_id: 8 },
		{ business_connection_id: "99" },
		{ from: { ...message.from!, is_bot: true } },
		{ text: "" },
	] satisfies Partial<TelegramMessage>[])
		assert.equal(dm(fields), undefined);
	assert.equal(tg.dm({ update_id: 2, edited_message: message }), undefined);
});
it("splits plain replies within Telegram limits, on the original thread", async (t) => {
	const posts: string[] = [];
	t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
		const body = JSON.parse(String(init.body));
		assert.equal(String(body.chat_id), "45");
		assert.equal(init.redirect, "error");
		if (!posts.length) assert.equal(body.reply_parameters.message_id, 7);
		posts.push(body.text);
		return Response.json({ ok: true, result: { ...message, text: body.text, message_id: 10 + posts.length } });
	});
	const tg = adapter();
	const dm = tg.dm({ update_id: 2, message })!;
	const text = `${"x".repeat(4095)}🌸${"y".repeat(55)}`;
	await tg.postMessage(dm.thread, { raw: text }, dm.id);
	assert.equal(posts.length, 2);
	assert.ok(posts.every((p) => p.length <= 4096 && p.isWellFormed()));
	assert.equal(posts.join(""), text);
});
it("does not echo network errors, bot URLs, or Telegram failure bodies", async (t) => {
	t.mock.method(globalThis, "fetch", async (url: string) => {
		throw new Error(url);
	});
	await assert.rejects(adapter().identify(), { message: "Telegram request failed" });
	t.mock.restoreAll();
	t.mock.method(globalThis, "fetch", async () => Response.json({ ok: false, description: token }));
	await assert.rejects(adapter().next(0), { message: "Telegram request failed" });
});
