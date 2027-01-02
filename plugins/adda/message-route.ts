import type { Context } from "@earendil-works/pi-roam/v1";
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";
import type { Post, Reply } from "./contract.ts";
import type { Address } from "./unread.ts";
export const messageRoute: RouteShape<Address | null> = {
	format: (address) =>
		address ? ["message", String(address.root), ...(address.reply ? [String(address.reply)] : [])] : [],
	parse: (segments) => {
		if (!segments.length) return { value: null, inner: [] };
		if (
			segments[0] !== "message" ||
			segments.length < 2 ||
			segments.length > 3 ||
			!segments.slice(1).every((id) => /^[1-9]\d*$/.test(id) && Number(id) < Number.MAX_SAFE_INTEGER)
		)
			return undefined;
		return { value: { root: Number(segments[1]), reply: Number(segments[2] ?? 0) }, inner: [] };
	},
};

export type WindowReader = {
	older: (args: { before: number }, ctx: Context) => Promise<readonly Post[]>;
	thread: (args: { root: number; before: number }, ctx: Context) => Promise<readonly Reply[]>;
};
export type MessageWindow = { posts: readonly Post[]; replies: readonly Reply[]; post: Post };
// Seek directly by channel-wide IDs. The reply lookup is scoped to the root,
// so a made-up root/reply pair cannot land on a neighbouring message.
export async function seek(reader: WindowReader, { root, reply }: Address, c: Context): Promise<MessageWindow | null> {
	const [posts, replies] = await Promise.all([
		reader.older({ before: root + 1 }, c),
		reply ? reader.thread({ root, before: reply + 1 }, c) : [],
	]);
	const post = posts.at(-1);
	if (post?.id !== root || (reply && replies.at(-1)?.id !== reply)) return null;
	return { post, posts, replies };
}
