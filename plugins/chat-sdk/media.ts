import type { TelegramMessage } from "@chat-adapter/telegram";

export const MAX_BYTES = 8 * 1024 * 1024;
export const tooLarge = "That attachment exceeds 8 MiB. Send a smaller file.";
export const unsupported = "Send a photo, a document or an Ogg voice note. Other media are not supported.";
export const failed = "Could not download that attachment. Please resend it.";
export const voiceNotice =
	"Voice note attached as audio only. No transcription is configured. Send the request as text.";

export function mediaOf(m: TelegramMessage) {
	if (m.animation || m.video || m.audio || m.video_note || m.sticker) return unsupported;
	const photo = m.photo?.reduce((best, p) => (p.width * p.height > best.width * best.height ? p : best), m.photo[0]!);
	const file = photo ?? m.document ?? m.voice;
	if (!file) return m.photo ? unsupported : undefined;
	if (m.voice?.mime_type && m.voice.mime_type !== "audio/ogg") return unsupported;
	if ((file.file_size ?? 0) > MAX_BYTES) return tooLarge;
	const name = m.document?.file_name
		?.split(/[\\/]/)
		.pop()
		?.replace(/[^a-zA-Z0-9_.-]/g, "_")
		.replace(/^\.+/, "")
		.slice(-120);
	return {
		id: file.file_id,
		size: file.file_size,
		label: photo ? "photo.jpg" : m.voice ? "voice.ogg" : name || "document",
		voice: !!m.voice,
	};
}
export type Media = Exclude<ReturnType<typeof mediaOf>, string | undefined>;

export async function download(response: Response, media: Media, size?: number) {
	if (!response.body) return failed;
	const stream = response.body.getReader();
	try {
		if (!response.ok) return failed;
		if (Number(response.headers.get("content-length")) > MAX_BYTES) return tooLarge;
		const chunks: Uint8Array[] = [];
		let length = 0;
		for (;;) {
			const { done, value } = await stream.read();
			if (done) break;
			length += value.length;
			if (length > MAX_BYTES) return tooLarge;
			chunks.push(value);
		}
		if (!length || [size, media.size].some((expected) => expected !== undefined && expected !== length))
			return failed;
		const bytes = Buffer.concat(chunks);
		if (media.voice && !bytes.subarray(0, 5).equals(Buffer.from("OggS\0"))) return unsupported;
		return bytes;
	} finally {
		await stream.cancel().catch(() => {});
	}
}
