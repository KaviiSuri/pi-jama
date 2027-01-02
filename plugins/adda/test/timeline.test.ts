import assert from "node:assert/strict";
import { it } from "node:test";
import type { Post } from "../contract.ts";
import { advance, prepend } from "../timeline.ts";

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
