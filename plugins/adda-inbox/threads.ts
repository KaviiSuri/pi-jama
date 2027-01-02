import { type Address, batch, type Notice } from "../adda/unread.ts";

export type Thread = { root: number; first: number; last: number; mentions: number; replies: number };
// A room's bounded unread window can arrive newest first. A mention in a
// followed thread is a single notice, not a second delivery.
export function threads(notices: readonly Notice[], later: readonly Address[] = []) {
	const groups = new Map<number, Thread>();
	for (const { root, reply, mention } of notices) {
		const group = groups.get(root) ?? { root, first: reply, last: reply, mentions: 0, replies: 0 };
		group.first = Math.min(group.first, reply);
		group.last = Math.max(group.last, reply);
		if (mention) group.mentions++;
		else group.replies++;
		groups.set(root, group);
	}
	// A new reply wakes a deferred thread. Never infer read state from Later.
	const through = new Map(later.map(({ root, reply }) => [root, reply]));
	const active: Thread[] = [];
	const deferred: Thread[] = [];
	for (const row of groups.values()) ((through.get(row.root) ?? -1) >= row.last ? deferred : active).push(row);
	return { rows: [...groups.values()], active, deferred, partial: notices.length > batch };
}
export function reason({ mentions, replies }: Thread) {
	return [
		mentions === 1 ? "Mentioned you" : mentions ? `${mentions} mentions` : "",
		replies === 1 ? "Reply to a thread you follow" : replies ? `${replies} replies to a thread you follow` : "",
	]
		.filter(Boolean)
		.join(" · ");
}
