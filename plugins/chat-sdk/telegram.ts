import { TelegramAdapter, type TelegramUpdate, type TelegramUser } from "@chat-adapter/telegram";
import { ConsoleLogger } from "chat";
import { download, failed, MAX_BYTES, type Media, mediaOf, tooLarge } from "./media.ts";

// Own the offset: the SDK's automatic poller can acknowledge before a Pi turn is durable.
// Keep the SDK's DM parser, thread addressing, typing and reply handling. Never follow a redirect or log an SDK error.
export class Telegram extends TelegramAdapter {
	private readonly credential: () => Promise<string>;
	private readonly signal: AbortSignal;
	constructor(credential: () => Promise<string>, signal: AbortSignal) {
		super({
			botToken: credential,
			mode: "polling",
			persistThreadHistory: false,
			logger: new ConsoleLogger("silent"),
			apiUrl: "https://api.telegram.org",
			longMessages: "split",
		});
		this.credential = credential;
		this.signal = signal;
	}
	protected override async telegramFetch<T>(method: string, payload?: Record<string, unknown> | FormData): Promise<T> {
		const token = await this.credential();
		try {
			const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload ?? {}),
				redirect: "error",
				signal: AbortSignal.any([this.signal, AbortSignal.timeout(35000)]),
			});
			const body = (await res.json()) as { ok: boolean; result: T };
			if (res.ok && body.ok) return body.result;
		} catch {
			/* Neither the URL nor Telegram's response belongs in a Pi error. */
		}
		throw new Error("Telegram request failed");
	}
	async attachment(media: Media) {
		try {
			const file = await this.telegramFetch<{ file_path?: string; file_size?: number }>("getFile", {
				file_id: media.id,
			});
			if ((file.file_size ?? 0) > MAX_BYTES) return tooLarge;
			if (!file.file_path || !/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(file.file_path))
				return failed;
			const token = await this.credential();
			return await download(
				await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
					redirect: "error",
					signal: AbortSignal.any([this.signal, AbortSignal.timeout(35000)]),
				}),
				media,
				file.file_size,
			);
		} catch {
			return failed;
		}
	}
	async identify() {
		const bot = await this.telegramFetch<TelegramUser>("getMe");
		if (!bot.is_bot || !Number.isSafeInteger(bot.id) || bot.id <= 0) throw new Error("Invalid bot");
		return String(bot.id);
	}
	async question(user: string, nonce: string, question: string, options: readonly string[]) {
		const sent = await this.telegramFetch<{ message_id: number }>("sendMessage", {
			chat_id: user,
			text: `Pi Inbox · ${nonce}\n\n${question}\n\n${options.length ? "Tap a button or reply to this message with the exact choice." : "Reply directly to this message."} Never send credentials.`,
			protect_content: true,
			link_preview_options: { is_disabled: true },
			...(options.length
				? {
						reply_markup: {
							inline_keyboard: options.map((text, i) => [{ text, callback_data: `pi:${nonce}:${i}` }]),
						},
					}
				: {}),
		});
		if (!Number.isSafeInteger(sent.message_id) || sent.message_id <= 0) throw new Error("Missing message");
		return sent.message_id;
	}
	async close(user: string, message: number) {
		await this.telegramFetch("editMessageText", {
			chat_id: user,
			message_id: message,
			text: "Pi Inbox · Closed. Check Pi for the outcome.",
			reply_markup: { inline_keyboard: [] },
		});
	}
	async acknowledge(id: string, accepted: boolean) {
		await this.telegramFetch("answerCallbackQuery", {
			callback_query_id: id,
			text: accepted ? "Answered in Pi" : "Unavailable. Check Pi.",
		});
	}
	async next(offset: number) {
		const updates = await this.telegramFetch<TelegramUpdate[]>("getUpdates", {
			offset,
			limit: 1,
			timeout: 20,
			allowed_updates: ["message", "callback_query"],
		});
		return updates[0];
	}
	dm(update: TelegramUpdate) {
		const m = update.message;
		if (
			!m ||
			m.chat.type !== "private" ||
			!m.from ||
			m.from.is_bot !== false ||
			m.from.id !== m.chat.id ||
			!Number.isSafeInteger(m.from.id) ||
			m.from.id <= 0 ||
			m.message_thread_id !== undefined ||
			m.business_connection_id ||
			m.sender_chat ||
			m.sender_business_bot ||
			!Number.isSafeInteger(m.message_id) ||
			m.message_id <= 0
		)
			return;
		const media = mediaOf(m);
		if (!media && !m.text?.trim()) return;
		const message = this.parseMessage(m);
		if (
			message.author.userId !== String(m.from.id) ||
			message.threadId !== this.encodeThreadId({ chatId: String(m.from.id) })
		)
			return;
		return {
			number: m.message_id,
			user: message.author.userId,
			thread: message.threadId,
			id: message.id,
			text: media ? "" : m.text!,
			caption: m.caption ?? "",
			media,
		};
	}
}
