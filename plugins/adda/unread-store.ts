import { and, bool, eq, int, PersonId, query, type TableOf, ThingId, type Tx } from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";
import type { Mention } from "./mention.ts";
import type { Address } from "./unread.ts";

const reader = { thing: ThingId, person: PersonId };
export const Follows = adda.table("follows", {
	version: 1,
	columns: { ...reader, root: int() },
	key: ["thing", "person", "root"],
	indexes: { thread: ["root", "thing", "person"] },
});
export const Pending = adda.table("pending", {
	version: 1,
	columns: { ...reader, root: int(), reply: int(), mention: bool() },
	key: ["thing", "person", "root", "reply"],
});
export const Cursors = adda.table("cursors", {
	version: 1,
	columns: { ...reader, through: int() },
	key: ["thing", "person"],
});
// Posts read out of order never advance the cursor over a missing post.
export const ReadAhead = adda.table("read-ahead", {
	version: 1,
	columns: { ...reader, root: int() },
	key: ["thing", "person", "root"],
});
type Store = {
	follows: TableOf<typeof Follows>;
	pending: TableOf<typeof Pending>;
	cursors: TableOf<typeof Cursors>;
	ahead: TableOf<typeof ReadAhead>;
};
type Reader = { thing: ThingId; person: PersonId };
export async function seen(tx: Tx, store: Store, who: Reader, items: readonly Address[]) {
	const key = { thing: who.thing, person: who.person };
	const start = (await tx.get(store.cursors, key))?.through ?? 0;
	for (const { root, reply } of items) {
		tx.delete(store.pending, { ...key, root, reply });
		if (!reply && root > start) tx.put(store.ahead, { ...key, root });
	}
	let through = start;
	while (await tx.get(store.ahead, { ...key, root: through + 1 })) tx.delete(store.ahead, { ...key, root: ++through });
	if (through !== start) tx.put(store.cursors, { ...key, through });
}
// Called only in the append transaction, after deduplication. Persist one
// address per recipient, never a second copy of the message or a role grant.
export async function notify(
	tx: Tx,
	store: Store,
	{ thing, person: author, mentions }: Reader & { mentions?: readonly Mention[] },
	root: number,
	reply = 0,
) {
	const tagged = new Set(mentions?.map((m) => m.person));
	const recipients = new Set(tagged);
	if (reply) {
		const followers = query(Follows).where((r) => and(eq(r.thing, thing), eq(r.root, root)));
		for await (const row of tx.rows(store.follows, followers)) recipients.add(row.person);
	} else await seen(tx, store, { thing, person: author }, [{ root, reply }]);
	recipients.delete(author);
	for (const person of recipients) tx.put(store.pending, { thing, person, root, reply, mention: tagged.has(person) });
}
