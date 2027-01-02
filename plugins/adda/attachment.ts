import { bytes, int, obj, type Static, str } from "@earendil-works/pi-roam/v1";

export const attachmentLimit = 1024 * 1024;
export const Contents = bytes({ min: 1, max: attachmentLimit });
export const Upload = obj({ name: str({ min: 1, max: 1024 }), data: Contents });
export type Upload = Static<typeof Upload>;
export const Attachment = obj({ name: str({ min: 1, max: 120 }), size: int({ min: 1, max: attachmentLimit }) });
export type Attachment = Static<typeof Attachment>;

// Never take a relative path, MIME type, claimed size or URL from the sender.
// Normalize before splitting so compatibility variants of separators cannot survive.
export function basename(raw: string) {
	const leaf = raw.normalize("NFKC").split(/[\\/]/u).at(-1) ?? "";
	const clean = leaf
		.replace(/[\p{C}<>:"|?*]/gu, "")
		.replace(/\s+/gu, " ")
		.replace(/^[. ]+/u, "");
	const name = Array.from(clean)
		.slice(0, 60)
		.join("")
		.replace(/[. ]+$/u, "");
	if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)) return "attachment.bin";
	return name;
}
