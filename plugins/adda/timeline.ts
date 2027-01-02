import type { Post, Reply } from "./contract.ts";
// The live query slides forward. Keep the rows it evicts while this room is open,
// including when a page requested against the previous window is still on the wire.
export function advance(posts: readonly Post[], latest: readonly Post[], recent: readonly Reply[] = []) {
	const end = posts.at(-1)?.id;
	// After a long disconnection start a new contiguous window. Earlier pages
	// can then reach the missed rows instead of hiding a hole between two ranges.
	if (!end || (latest[0] && latest[0].id > end + 1)) return latest;
	const added = latest.filter((p) => p.id > end);
	return refreshCounts([...posts, ...added], latest, recent);
}
export function refreshCounts(posts: readonly Post[], roots: readonly Post[], recent: readonly Reply[]) {
	const counts = new Map(roots.map((p) => [p.id, p.replies]));
	for (const r of recent) counts.set(r.root, Math.max(counts.get(r.root) ?? 0, r.position));
	return posts.map((p) => {
		const replies = counts.get(p.id);
		return replies && replies > p.replies ? { ...p, replies } : p;
	});
}
export function prepend(posts: readonly Post[], page: readonly Post[]) {
	const end = page.at(-1)?.id;
	return end && end + 1 === posts[0]?.id ? [...page, ...posts] : posts;
}

// A thread page and live channel replies can overlap or arrive in either order.
// Keep only the contiguous suffix after a reconnect; page back across the gap.
export function mergeReplies(current: readonly Reply[], incoming: readonly Reply[]) {
	if (!incoming.length) return current;
	const byPosition = new Map([...current, ...incoming].map((r) => [r.position, r]));
	const tail: Reply[] = [];
	let position = Math.max(current.at(-1)?.position ?? 0, incoming.at(-1)?.position ?? 0);
	while (byPosition.has(position)) tail.push(byPosition.get(position--)!);
	return tail.reverse();
}

// A burst elsewhere can evict every reply to the open thread. A gap in
// channel-wide reply IDs, not just thread positions, needs a fresh read.
export function missedReplies(last: number, recent: readonly Reply[]) {
	return !!recent.length && recent[0]!.id > last + 1;
}
