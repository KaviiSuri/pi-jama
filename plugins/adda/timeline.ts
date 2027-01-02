import type { Post } from "./contract.ts";
// The live query slides forward. Keep the rows it evicts while this room is open,
// including when a page requested against the previous window is still on the wire.
export function advance(posts: readonly Post[], latest: readonly Post[]) {
	const end = posts.at(-1)?.id;
	// After a long disconnection start a new contiguous window. Earlier pages
	// can then reach the missed rows instead of hiding a hole between two ranges.
	if (!end || (latest[0] && latest[0].id > end + 1)) return latest;
	const added = latest.filter((p) => p.id > end);
	return added.length ? [...posts, ...added] : posts;
}
export function prepend(posts: readonly Post[], page: readonly Post[]) {
	const end = page.at(-1)?.id;
	return end && end + 1 === posts[0]?.id ? [...page, ...posts] : posts;
}
