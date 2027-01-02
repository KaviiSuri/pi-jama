import assert from "node:assert/strict";
import { it } from "node:test";
import type { Post, Reply } from "../contract.ts";
import { advance, mergeReplies, missedReplies, prepend, refreshCounts } from "../timeline.ts";

const page = (start: number) => Array.from({ length: 50 }, (_, i) => ({ id: start + i }) as Post);
it("keeps the seam when post 101 arrives before or after the older page", () => {
	const earlier = page(1),
		tail = page(51),
		next = page(52);
	const during = prepend(advance(tail, next), earlier);
	assert.deepEqual(during, advance(prepend(tail, earlier), next));
	assert.deepEqual(
		during.map((p) => p.id),
		Array.from({ length: 101 }, (_, i) => i + 1),
	);
	assert.deepEqual(prepend(advance(tail, page(130)), earlier), page(130));
});

it("repairs older root counts after other threads evict the missed reply", () => {
	const root = { id: 1, replies: 1 } as Post;
	const tail = page(2);
	const old = [root, ...tail];
	const seen = [{ id: 2, root: 1, position: 2 } as Reply];
	assert.equal(advance(old, tail, seen)[0]?.replies, 2);
	const burst = Array.from({ length: 50 }, (_, i) => ({ id: i + 3, root: 2, position: i + 1 }) as Reply);
	assert.equal(missedReplies(1, burst), true);
	assert.equal(missedReplies(2, burst), false);
	const restored = refreshCounts(old, [{ ...root, replies: 3 }], seen);
	assert.equal(restored[0]?.replies, 3);
});
it("merges overlapping thread pages and never splices across a reconnect gap", () => {
	const rows = (...positions: number[]) => positions.map((position) => ({ position }) as Reply);
	assert.deepEqual(mergeReplies(rows(3, 4), rows(1, 2, 3)), rows(1, 2, 3, 4));
	assert.deepEqual(mergeReplies(rows(1, 2), rows(5, 6)), rows(5, 6));
	assert.deepEqual(mergeReplies(rows(5, 6), rows(1, 2)), rows(5, 6));
});
