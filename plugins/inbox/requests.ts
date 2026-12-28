import { type RequestId, RequestInbox, type RequestView } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";

const PAGE_SIZE = 100;

/** Publish only complete reads: a later page can still match an unread chat. */
export function useRequests(): readonly RequestView[] | undefined {
	const hold = useHeld(RequestInbox, {}, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [read, setRead] = useState<{ held: typeof held; revision: typeof revision; rows: RequestView[] }>();
	useEffect(() => {
		if (!held) return;
		let current = true;
		void (async () => {
			const rows: RequestView[] = [];
			let after: RequestId | undefined;
			do {
				const cursor = after === undefined ? { limit: PAGE_SIZE } : { limit: PAGE_SIZE, after };
				const reply = await overlap((ctx) => held.plain.actionablePage(cursor, ctx));
				if (!current || reply.kind !== "done") return;
				rows.push(...reply.value.rows);
				after = reply.value.next;
			} while (after !== undefined);
			setRead({ held, revision, rows });
		})();
		return () => {
			current = false;
		};
	}, [held, revision, overlap]);
	return read && read.held === held && read.revision === revision ? read.rows : undefined;
}
