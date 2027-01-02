import {
	and,
	arr,
	bool,
	type Context,
	callerKeyOf,
	eq,
	int,
	json,
	obj,
	PersonId,
	type PiRoamPrincipal,
	query,
	type Self,
	type TableOf,
	ThingId,
	type Tx,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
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
	columns: { ...reader, through: int(), ahead: json(arr(obj({ start: int(), end: int() })), { version: 1 }) },
	key: ["thing", "person"],
});
type Store = {
	follows: TableOf<typeof Follows>;
	pending: TableOf<typeof Pending>;
	cursors: TableOf<typeof Cursors>;
};
type Reader = { thing: ThingId; person: PersonId };
// Fold contiguous runs, not individual posts. Closing a 10,000-post gap
// should not require 10,000 reads and deletes in the acknowledgement tx.
type Run = { start: number; end: number };
export function advanceRead(through: number, ahead: readonly Run[], posts: readonly number[]) {
	const runs: Run[] = [];
	for (const { start, end } of [...ahead, ...posts.map((start) => ({ start, end: start }))].sort(
		(a, b) => a.start - b.start,
	)) {
		if (start <= through + 1) {
			through = Math.max(through, end);
			continue;
		}
		const last = runs.at(-1);
		if (last && start <= last.end + 1) last.end = Math.max(end, last.end);
		else runs.push({ start, end });
	}
	return { through, ahead: runs };
}
export async function seen(tx: Tx, store: Store, key: Reader, items: readonly Address[]) {
	const posts: number[] = [];
	for (const { root, reply } of items) {
		tx.delete(store.pending, { ...key, root, reply });
		if (!reply) posts.push(root);
	}
	if (!posts.length) return;
	const current = await tx.get(store.cursors, key);
	const next = advanceRead(current?.through ?? 0, current?.ahead ?? [], posts);
	tx.put(store.cursors, { ...key, ...next });
}
// Check effective native access before each delivery, outside the database
// transaction. Only the immutable DM pair can have followed a DM thread.
export function followerCheck(self: Self<PiRoamPrincipal>, store: Store) {
	const things = self.get(Things, {});
	return async (workspace: WorkspaceId, thing: ThingId, root: number, ctx: Context) => {
		const checked = new Map<PersonId, boolean>();
		// A stale person lookup must not veto someone else's reply. If lookup
		// fails, skip this delivery without treating a transient error as revocation.
		const check = async (person: PersonId) => {
			try {
				const grant = await things.answerOf(
					{ workspace, thing, callerKey: callerKeyOf({ kind: "person", person }) },
					ctx,
				);
				checked.set(person, grant?.ticks.includes("read") ?? false);
			} catch {
				return;
			}
		};
		let checks: Promise<void>[] = [];
		const followers = query(Follows).where((r) => and(eq(r.thing, thing), eq(r.root, root)));
		for await (const { person } of store.follows.rows(followers, ctx)) {
			checks.push(check(person));
			if (checks.length === 16) {
				await Promise.all(checks);
				checks = [];
			}
		}
		await Promise.all(checks);
		return checked;
	};
}
// Only in the append transaction, after deduplication. An attributed bot
// reply omits person and does not advance any person's read cursor.
export async function notify(
	tx: Tx,
	store: Store,
	{ thing, person: author, mentions }: { thing: ThingId; person?: PersonId; mentions?: readonly Mention[] },
	root: number,
	reply?: { id: number; followers: ReadonlyMap<PersonId, boolean> },
) {
	const tagged = new Set(mentions?.map((m) => m.person));
	const recipients = new Set(tagged);
	if (reply) {
		for (const [person, allowed] of reply.followers) {
			if (!allowed) {
				tx.deleteWhere(store.follows, (r) => and(eq(r.thing, thing), eq(r.person, person)));
				tx.deleteWhere(store.pending, (r) => and(eq(r.thing, thing), eq(r.person, person)));
				continue;
			}
			if (await tx.get(store.follows, { thing, person, root })) recipients.add(person);
		}
	} else if (author) await seen(tx, store, { thing, person: author }, [{ root, reply: 0 }]);
	if (author) recipients.delete(author);
	for (const person of recipients)
		tx.put(store.pending, { thing, person, root, reply: reply?.id ?? 0, mention: tagged.has(person) });
}
