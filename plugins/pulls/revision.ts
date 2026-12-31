import type { PullRevision } from "../board/contract.web.ts";

export function sameRevision(a: PullRevision, b: PullRevision) {
	return a.head === b.head && a.base === b.base && a.branch === b.branch;
}

/** GitHub's files endpoint has no revision argument. Never append a page from another revision. */
export async function guardedPage<T>(
	expected: PullRevision,
	revision: () => Promise<PullRevision>,
	files: () => Promise<T>,
) {
	const check = async () => {
		if (!sameRevision(expected, await revision()))
			throw new Error("The PR changed. Refresh to review the new revision.");
	};
	await check();
	const page = await files();
	await check();
	return page;
}
