import {
	allow,
	arr,
	bool,
	type Context,
	constant,
	deny,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	method,
	type NamedQuery,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Self,
	type StoreSelf,
	ThingId,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { givesTo, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { adda, Channel, Log } from "./contract.ts";
import { Pin, Pins, Preview, pinLimit, type SetPin } from "./pins.ts";

// History owns the pin references and the messages in the same transaction.
// Names and excerpts are read from the originals only when the sheet opens.
const Marks = adda.table("pins", {
	version: 1,
	columns: { thing: ThingId, root: int(), at: EpochMs },
	key: ["thing", "root"],
	indexes: { latest: ["thing", "at", "root"] },
});
const room = obj({ thing: ThingId });
export const pinMembers = {
	pins: queries(Pin, { inChannel: room }),
	setPin: method(obj({ thing: ThingId, root: int({ min: 1 }), active: bool() })),
	pinPreviews: method(room, arr(Preview)),
};
const newest = (thing: ThingId) =>
	query(Marks)
		.where((p) => eq(p.thing, thing))
		.orderBy((p) => p.at, "desc");
export function pinStore(
	self: StoreSelf<PiRoamPrincipal>,
	read: (tx: Tx, thing: ThingId, id: number) => Promise<{ name: string; text: string } | undefined>,
) {
	const marks = self.table(Marks);
	return {
		remove: (tx: Tx, thing: ThingId, root: number) => tx.delete(marks, { thing, root }),
		clear: (tx: Tx, thing: ThingId) => tx.deleteWhere(marks, (p) => eq(p.thing, thing)),
		members: {
			pins: self.queries(
				marks,
				{ reads: ["root"], map: ({ root }) => ({ root }) },
				{ inChannel: ({ thing }: { thing: ThingId }) => newest(thing) },
			),
			setPin: ({ thing, root, active }: SetPin & { thing: ThingId }, ctx: Context) =>
				self.tx(async (tx) => {
					const key = { thing, root };
					if (!active) {
						tx.delete(marks, key);
						return null;
					}
					if (await tx.get(marks, key)) return null;
					if (!(await read(tx, thing, root))) throw invalid("args", "Message unavailable");
					if ((await tx.page(marks, newest(thing), pinLimit)).items.length >= pinLimit)
						throw invalid("args", `Unpin a message first. Channels hold up to ${pinLimit} pins.`);
					tx.put(marks, { ...key, at: epochNow() });
					return null;
				}, ctx),
			pinPreviews: ({ thing }: { thing: ThingId }, ctx: Context) =>
				self.tx(async (tx) => {
					const previews: Preview[] = [];
					for (const { root } of (await tx.page(marks, newest(thing), pinLimit)).items) {
						const post = await read(tx, thing, root);
						if (!post) continue;
						const excerpt = Array.from(post.text).slice(0, 140).join("");
						previews.push({
							root,
							name: post.name,
							excerpt: excerpt + (excerpt.length < post.text.length ? "…" : ""),
						});
					}
					return previews;
				}, ctx),
		},
	};
}
type Room = { thing: ThingId };
type PinHistory = {
	pins: { inChannel: NamedQuery<{ root: number }, Room> };
	setPin: (args: Room & SetPin, c: Context) => Promise<null>;
	pinPreviews: (args: Room, c: Context) => Promise<Preview[]>;
};
export function servePins(host: FacetHost<PiRoamPrincipal>, history: (self: Self<PiRoamPrincipal>) => PinHistory) {
	host.serve(
		Pins,
		(_params, _principal, { thing }, self) => {
			const source = history(self);
			const items = self.liveQuery(source.pins.inChannel, { thing }, { first: pinLimit });
			return {
				items: self.derive([items], ([page]) => page.rows),
				set: (args, c) => source.setPin({ ...args, thing }, c),
				previews: (_, c) => source.pinPreviews({ thing }, c),
			};
		},
		{
			admit: ({ workspace }, principal, self) => {
				const denied = deny("Pins unavailable");
				if (principal.kind !== "person") return constant(denied);
				const kind = self.get(WorkspaceKindOf, { workspace }).kind;
				return self.derive([kind, givesTo(self, workspace, principal)], ([type, answers]) => {
					if (type === Channel.name)
						for (const [id, row] of Object.entries(answers)) {
							if (row.depth === 0 && row.kind === Log.name && row.ticks.includes("read"))
								return allow({
									thing: id as ThingId,
									granted: row.ticks.includes("write") ? ["write" as const] : [],
								});
						}
					return denied;
				});
			},
		},
	);
}
