import { randomUUID } from "node:crypto";
import {
	and,
	eq,
	type FacetHost,
	forbidden,
	int,
	method,
	nullable,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { bridge } from "./contract.ts";
import { Cursor, cursor, watchKey } from "./watch.ts";

const key = obj(watchKey);
type Key = Static<typeof key>;
const Watches = bridge.table("watches", {
	version: 1,
	columns: { ...watchKey, root: int(), ...cursor },
	key: ["person", "bot", "channel", "thing", "root"],
});
export const Bookmarks = bridge.local("bookmarks", {
	version: 1,
	params: {},
	members: {
		one: queries(Cursor, { at: key }),
		get: method(key, nullable(Cursor)),
		start: method(obj({ ...watchKey, after: cursor.after })),
		stop: method(obj({ ...watchKey, generation: cursor.generation })),
	},
});
export function serveBookmarks(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Bookmarks, (_, self) => {
		const table = self.table(Watches);
		return {
			one: self.queries(
				table,
				{ reads: ["generation", "after"], map: ({ generation, after }) => ({ generation, after }) },
				{
					at: ({ person, bot, channel, thing, root }: Key) =>
						query(Watches).where((r) =>
							and(
								eq(r.person, person),
								eq(r.bot, bot),
								eq(r.channel, channel),
								eq(r.thing, thing),
								eq(r.root, root),
							),
						),
				},
			),
			get: (args, c) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, args);
					return row ? { generation: row.generation, after: row.after } : null;
				}, c),
			start: ({ after, ...args }, c) =>
				self.tx(async (tx) => {
					if (!(await tx.get(table, args))) tx.put(table, { ...args, after, generation: randomUUID() });
					return null;
				}, c),
			stop: ({ generation, ...args }, c) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, args))?.generation !== generation) throw forbidden("Watch changed");
					tx.delete(table, args);
					return null;
				}, c),
		};
	});
}
