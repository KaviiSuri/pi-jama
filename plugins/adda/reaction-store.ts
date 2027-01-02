import { and, eq, int, PersonId, query, str, type TableOf, ThingId, type Tx } from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";
import { emojis, type SetReaction, type Summary, type Target } from "./reaction.ts";

const message = { thing: ThingId, kind: str(), id: int() };
export const Members = adda.table("reaction-members", {
	version: 1,
	columns: { ...message, emoji: str(), person: PersonId },
	key: ["thing", "kind", "id", "emoji", "person"],
});
export const Totals = adda.table("reaction-totals", {
	version: 1,
	columns: { ...message, emoji: str(), count: int() },
	key: ["thing", "kind", "id", "emoji"],
});
// One live invalidation per channel. Names and membership never leave this store.
export const Changes = adda.table("reaction-changes", {
	version: 1,
	columns: { ...message, version: int() },
	key: ["thing"],
});
type Store = { members: TableOf<typeof Members>; totals: TableOf<typeof Totals>; changes: TableOf<typeof Changes> };
type Reader = { thing: ThingId; person: PersonId };
export async function setReaction(
	tx: Tx,
	store: Store,
	{ thing, person, kind, id, emoji, active }: Reader & SetReaction,
) {
	const key = { thing, kind, id, emoji };
	const member = { ...key, person };
	// Set the requested state, never invert it on a retry.
	if (!!(await tx.get(store.members, member)) === active) return null;
	const count = ((await tx.get(store.totals, key))?.count ?? 0) + (active ? 1 : -1);
	if (active) tx.put(store.members, member);
	else tx.delete(store.members, member);
	if (count) tx.put(store.totals, { ...key, count });
	else tx.delete(store.totals, key);
	const version = ((await tx.get(store.changes, { thing }))?.version ?? 0) + 1;
	tx.put(store.changes, { thing, kind, id, version });
	return null;
}
export async function summaries(
	tx: Tx,
	store: Store,
	{ thing, person, targets }: Reader & { targets: readonly Target[] },
) {
	const result: Summary[] = [];
	for (const { kind, id } of targets) {
		const q = query(Totals).where((r) => and(eq(r.thing, thing), eq(r.kind, kind), eq(r.id, id)));
		const totals = (await tx.page(store.totals, q, emojis.length)).items;
		for (const { emoji, count } of totals) {
			const choice = emojis.find((e) => e === emoji);
			if (!choice) continue;
			const active = !!(await tx.get(store.members, { thing, person, kind, id, emoji }));
			result.push({ kind, id, emoji: choice, count, active });
		}
	}
	return result;
}
