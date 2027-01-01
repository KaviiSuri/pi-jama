import { randomBytes } from "node:crypto";
import type { TelegramUpdate } from "@chat-adapter/telegram";
import {
	type Ctx,
	checkValue,
	type Host,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	type RequestView,
	sessionOf,
	withTicks,
} from "@earendil-works/pi-roam/v1";

import { Ask, AskInput, faultOf } from "../inbox/contract.ts";
import { QuestionOrigin } from "../inbox/own.ts";
import { type Card, type Data, type Grant, Store } from "./store.ts";
import type { Telegram } from "./telegram.ts";
import { Trace } from "./trace.ts";

type Runtime = Host<PiRoamPrincipal>;
type Context = Ctx<PiRoamPrincipal>;
// No approval types, folded context, request metadata or vault prompts cross this boundary.
const sensitive =
	/password|passphrase|private.key|credential|api.?key|access.?key|secret|token|seed phrase|one.time|verification code|\botp\b|\bpin\b|[a-z\d_/-]{24,}|\p{Cc}|\p{Bidi_Control}|\b\d{6,}\b|bearer\s|https?:\/\/|\b(?:sk|ghp|xoxb)[_-]/iu;
export function present(view: RequestView, now: number) {
	if (
		view.type !== Ask.name ||
		!view.canAnswer ||
		!view.available ||
		view.youAnswered ||
		view.youDeclined ||
		view.outcome ||
		view.expiresAt <= now ||
		view.rule.kind !== "first" ||
		checkValue(AskInput, view.input)
	)
		return;
	const input = view.input as AskInput;
	const { question, options = [] } = input;
	if (faultOf(input) || [question, ...options].some((s) => sensitive.test(s) || !s.trim() || s !== s.trim())) return;
	return { question, options };
}
export function selection(
	card: Card,
	options: readonly string[],
	update: TelegramUpdate,
	tg: Telegram,
	{ user, bot }: Data["status"],
) {
	const cb = update.callback_query;
	const message = cb?.message ?? update.message?.reply_to_message;
	if (
		!card.nonce ||
		!card.message ||
		!message ||
		message.chat.type !== "private" ||
		String(message.chat.id) !== user ||
		message.message_id !== card.message ||
		message.from?.is_bot !== true ||
		String(message.from.id) !== bot ||
		message.message_thread_id !== undefined ||
		message.business_connection_id
	)
		return;
	if (cb) {
		if (cb.inline_message_id || cb.from.is_bot !== false || String(cb.from.id) !== user) return;
		return options.find((_, i) => cb.data === `pi:${card.nonce}:${i}`);
	}
	if (update.message && ("forward_origin" in update.message || "forward_date" in update.message)) return;
	const dm = tg.dm(update);
	const text = dm?.text.trim();
	if (
		dm?.user !== user ||
		!text ||
		text.length > 4000 ||
		text.startsWith("/") ||
		sensitive.test(text) ||
		!message.text?.startsWith(`Pi Inbox · ${card.nonce}\n`)
	)
		return;
	return options.length ? options.find((o) => o === text) : text;
}
export function decisionUpdate(update: TelegramUpdate) {
	return !!update.callback_query || update.message?.reply_to_message?.text?.startsWith("Pi Inbox · ") === true;
}
async function consent(data: Data, ctx: Context) {
	const { thing, user, bot, mode } = data.status;
	if (mode !== "active" || !data.session) return;
	const store = await ctx.get(Store, {});
	const grant = await store.grant({ thing }, ctx);
	if (
		!grant ||
		grant.person !== data.person ||
		grant.workspace !== data.workspace ||
		grant.user !== user ||
		grant.bot !== bot ||
		(await store.read({ thing }, ctx))?.status.version !== data.status.version
	)
		return;
	return grant;
}
async function read(host: Runtime, data: Data, request: RequestId, ctx: Context, grant: Grant) {
	if (!data.session) return;
	const session = sessionOf(data.session);
	const origin = await (await ctx.get(QuestionOrigin, {})).read({ request }, ctx);
	const source = origin?.source;
	if (
		!origin ||
		origin.session !== session ||
		source?.kind !== "plugin" ||
		source.plugin !== "kavii.chat-sdk" ||
		!source.name.startsWith(`Telegram ${data.status.user} · ${data.status.bot}/`)
	)
		return;
	// The label is only a lookup hint. Verify the native ordinary request, its
	// exact transcript placement and the durable Telegram input before a person-scoped read.
	const dm = Number(source.name.split("/").at(-1));
	if (!Number.isSafeInteger(dm) || dm <= grant.after || dm > data.lastMessage) return;
	const link = {
		request,
		dm,
		thing: grant.thing,
		user: grant.user,
		person: grant.person,
		conversation: origin.conversation,
	};
	const entry = await (await ctx.get(Trace, { session })).verify(link, ctx).catch(() => null);
	if (!entry || (await consent(data, ctx))?.generation !== grant.generation) return;
	// The principal comes from the owner-only pairing, never the Telegram payload.
	// Request.read projects away conversation identity without transcript access.
	const view = await host
		.root(async (owner) => (await owner.get(Request, { request })).read!({}, owner), ctx, {
			principal: { kind: "person", person: data.person, name: "Telegram" },
		})
		.catch(() => undefined);
	if (
		!view ||
		view.request !== request ||
		view.raisedAt < grant.since ||
		view.conversation?.entry !== entry ||
		view.workspace !== data.session ||
		view.conversation?.session !== session ||
		view.conversation.key !== origin.conversation
	)
		return;
	const prompt = present(view, Date.now());
	return prompt ? { ...prompt, link } : undefined;
}
// The session's native request list is authoritative, including after a restart.
export async function sync(host: Runtime, data: Data, tg: Telegram, ctx: Context) {
	if (!data.session || data.status.mode !== "active") return;
	const { thing, user, version } = data.status;
	const routes = await ctx.get(Store, {});

	const session = sessionOf(data.session);
	const grant = await consent(data, ctx);
	if (!grant) {
		// After revocation only remove stale keyboards. Do not inspect or publish any Inbox requests.
		const retired = await routes.cards({ thing }, ctx);
		for (const card of retired) if (card.message) await tg.close(user, card.message).catch(() => {});
		if (retired.length) await routes.saveCards({ thing, version, cards: [] }, ctx);
		return;
	}
	const metadata = await routes.history({ thing }, ctx);
	for (const receipt of metadata) {
		if (!receipt.pending || receipt.generation !== grant.generation || receipt.session !== data.session) continue;
		const result =
			Date.now() - receipt.at < 600000 ? await (await ctx.get(Trace, { session })).result(receipt.link, ctx) : null;
		if (result?.pending) continue;
		if ((await consent(data, ctx))?.generation !== grant.generation) return;
		await routes.record({ ...receipt, pending: false }, ctx);
		if (result?.text && !sensitive.test(result.text.replaceAll("\n", " ")))
			await tg.postMessage(tg.encodeThreadId({ chatId: user }), { raw: result.text }, `${user}:${receipt.link.dm}`);
	}
	const previous = await routes.cards({ thing }, ctx);
	const cards: Card[] = [];
	const save = () => routes.saveCards({ thing, version, cards }, ctx);
	const requests = await (await ctx.get(QuestionOrigin, {})).list({ session }, ctx);
	for (const card of previous) {
		if (card.nonce && card.generation === grant.generation && (await read(host, data, card.request, ctx, grant)))
			cards.push(card);
		else if (card.message) await tg.close(user, card.message).catch(() => {});
	}
	if (cards.length !== previous.length) await save();
	for (const request of requests) {
		if (cards.length >= 100 || cards.some((c) => c.request === request)) continue;
		const prompt = await read(host, data, request, ctx, grant);
		if (!prompt) continue;
		// Claim before HTTP. An interrupted post cannot be answered or duplicated.
		const nonce = randomBytes(12).toString("base64url");
		cards.push({ request, nonce, message: 0, generation: grant.generation });
		await save();
		const message = await tg.question(user, nonce, prompt.question, prompt.options);
		cards[cards.length - 1] = { request, nonce, message, generation: grant.generation };
		await save();
	}
}
export async function decide(
	host: Runtime,
	data: Data,
	tg: Telegram,
	update: TelegramUpdate,
	current: () => Promise<unknown>,
	ctx: Context,
) {
	const { thing } = data.status;
	const id = update.callback_query?.message?.message_id ?? update.message?.reply_to_message?.message_id;
	const card = (await (await ctx.get(Store, {})).cards({ thing }, ctx)).find((c) => c.message === id);
	if (!card || !data.session || data.status.mode !== "active") return false;
	const grant = await consent(data, ctx);
	if (!grant || grant.generation !== card.generation) return false;
	await current();
	const prompt = await read(host, data, card.request, ctx, grant);
	if (!prompt) return false;
	const text = selection(card, prompt.options, update, tg, data.status);
	if (!text) return false;

	const accepted = await host
		.root(
			async (owner) => {
				// Request.answer rechecks eligibility, expiry and the first-answer race at commit.
				const ref = withTicks(await owner.get(Request, { request: card.request }), "respond");
				if (!ref) return false;
				const again = await read(host, data, card.request, ctx, grant);
				if (!again || JSON.stringify(again) !== JSON.stringify(prompt)) return false;
				const cards = await (await ctx.get(Store, {})).cards({ thing }, ctx);
				if (
					!cards.some(
						(c) =>
							c.request === card.request &&
							c.nonce === card.nonce &&
							c.generation === grant.generation &&
							c.message === id,
					)
				)
					return false;
				await current();
				const outcome = await ref.answer({ answer: { text } }, owner);
				return (
					outcome?.kind === "resolved" &&
					outcome.answers.length === 1 &&
					outcome.answers[0]?.person === data.person
				);
			},
			ctx,
			{ principal: { kind: "person", person: data.person, name: "Telegram" } },
		)
		.catch(() => false);
	if (accepted)
		await (await ctx.get(Store, {})).record(
			{
				link: prompt.link,
				session: data.session,
				bot: grant.bot,
				card: card.message,
				update: update.update_id,
				at: Date.now(),
				generation: grant.generation,
				pending: true,
			},
			ctx,
		);
	return accepted;
}
