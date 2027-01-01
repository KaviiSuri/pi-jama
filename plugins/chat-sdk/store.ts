import {
	arr,
	bool,
	eq,
	type FacetHost,
	forbidden,
	int,
	json,
	method,
	nullable,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type RequestId,
	type Static,
	str,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Status } from "./contract.ts";
import { chatPlugin } from "./plugin.ts";
import { Link } from "./trace.ts";

// Only routing and checkpoints. No inbound text, transcript, or raw Telegram response.
const Data = obj({
	workspace: WorkspaceId,
	person: PersonId,
	token: str(),
	status: Status,
	offset: int(),
	seenAt: int(),
	session: nullable(WorkspaceId),
	pending: int(),
	lastMessage: int(),
});
export type Data = Static<typeof Data>;
export const MAX_CONNECTIONS = 100;
const Rows = chatPlugin.table("routes", {
	version: 1,
	columns: { thing: ThingId, workspace: WorkspaceId, data: json(Data, { version: 1 }) },
	key: ["thing"],
	indexes: { by_bot: ["workspace"] },
});
const Bots = chatPlugin.table("accounts", { version: 1, columns: { bot: str(), thing: ThingId }, key: ["bot"] });
// Separate from v1 routes: no consent row means off, including after an upgrade.
const GrantFields = {
	thing: ThingId,
	workspace: WorkspaceId,
	person: PersonId,
	bot: str(),
	user: str(),
	generation: int(),
	after: int(),
	since: int(),
};
const Grant = obj(GrantFields);
export type Grant = Static<typeof Grant>;
const Grants = chatPlugin.table("inbox-consent", {
	version: 1,
	columns: GrantFields,
	key: ["thing"],
	indexes: { at: ["workspace"] },
});
const Card = obj({ request: str<RequestId>(), nonce: str(), message: int(), generation: int() });
export type Card = Static<typeof Card>;
// No answer, prompt, nonce or credential is retained in the audit record.
const Receipt = obj({
	link: Link,
	generation: int(),
	session: WorkspaceId,
	bot: str(),
	card: int(),
	update: int(),
	at: int(),
	pending: bool(),
});
const Audit = chatPlugin.table("inbox-audit", {
	version: 1,
	columns: { thing: ThingId, history: json(arr(Receipt), { version: 1 }) },
	key: ["thing"],
});
const Cards = chatPlugin.table("cards", {
	version: 1,
	columns: { thing: ThingId, cards: json(arr(Card), { version: 1 }) },
	key: ["thing"],
});
const Key = obj({ thing: ThingId });
export const Store = chatPlugin.local("routes", {
	version: 1,
	params: {},
	members: {
		record: method(Receipt),
		history: method(Key, arr(Receipt)),
		grants: queries(Grant, { at: obj({ workspace: WorkspaceId }) }),
		grant: method(Key, nullable(Grant)),
		consent: method(obj({ thing: ThingId, version: int(), enable: bool() })),
		routes: queries(Data, { all: obj({}), at: obj({ workspace: WorkspaceId }) }),
		read: method(Key, nullable(Data)),
		cards: method(Key, arr(Card)),
		saveCards: method(obj({ thing: ThingId, version: int(), cards: arr(Card) })),
		write: method(Data),
		remove: method(Key),
	},
});
export function serveStore(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_, self) => {
		const audit = self.table(Audit);
		const grants = self.table(Grants);
		const cards = self.table(Cards);
		const rows = self.table(Rows),
			bots = self.table(Bots);
		return {
			record: (receipt, ctx) =>
				self.tx(async (tx) => {
					const { thing, request } = receipt.link;
					const existing = (await tx.get(audit, { thing }))?.history ?? [];
					const history = [receipt, ...existing.filter((r) => r.link.request !== request)].slice(0, 100);
					tx.put(audit, { thing, history });
					return null;
				}, ctx),
			history: (key, ctx) => self.tx(async (tx) => (await tx.get(audit, key))?.history ?? [], ctx),
			grants: self.queries(
				grants,
				{ reads: ["thing", "workspace", "person", "bot", "user", "generation", "after", "since"], map: (r) => r },
				{
					at: ({ workspace }: { workspace: WorkspaceId }) =>
						query(Grants).where((r) => eq(r.workspace, workspace)),
				},
			),
			grant: (key, ctx) => self.tx(async (tx) => (await tx.get(grants, key)) ?? null, ctx),
			consent: ({ thing, version, enable }, ctx) =>
				self.tx(async (tx) => {
					const route = await tx.get(rows, { thing });
					if (!route || route.data.status.version !== version || enable === !!(await tx.get(grants, { thing })))
						throw forbidden("chat-sdk: connection changed");
					const { data } = route;
					const { bot, user, mode } = data.status;
					if (enable) {
						if (!user || mode !== "active" || data.pending)
							throw forbidden("chat-sdk: wait for the current turn");
						tx.put(grants, {
							thing,
							workspace: data.workspace,
							person: data.person,
							bot,
							user,
							generation: version + 1,
							since: Date.now(),
							after: data.lastMessage,
						});
					} else tx.delete(grants, { thing });
					const old = await tx.get(cards, { thing });
					if (old) tx.put(cards, { thing, cards: old.cards.map((c) => ({ ...c, nonce: "" })) });
					tx.put(rows, { ...route, data: { ...data, status: { ...data.status, version: version + 1 } } });
					return null;
				}, ctx),
			routes: self.queries(
				rows,
				{ reads: ["data"], map: ({ data }) => data },
				{
					all: (_: Record<never, never>) => query(Rows).orderBy((r) => r.thing),
					at: ({ workspace }: { workspace: WorkspaceId }) => query(Rows).where((r) => eq(r.workspace, workspace)),
				},
			),
			cards: (key, ctx) => self.tx(async (tx) => (await tx.get(cards, key))?.cards ?? [], ctx),
			saveCards: ({ thing, version, cards: next }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { thing });
					if (row?.data.status.version !== version || row.data.status.mode !== "active")
						throw forbidden("chat-sdk: stale connection");
					tx.put(cards, { thing, cards: next });
					return null;
				}, ctx),
			read: (key, ctx) => self.tx(async (tx) => (await tx.get(rows, key))?.data ?? null, ctx),
			write: (data, ctx) =>
				self.tx(async (tx) => {
					const { thing, bot, version } = data.status;
					const previous = await tx.get(rows, { thing });
					if (version !== (previous?.data.status.version ?? 0) + 1) throw forbidden("chat-sdk: stale connection");
					if (!previous) {
						const page = await tx.page(
							rows,
							query(Rows).orderBy((r) => r.thing),
							MAX_CONNECTIONS,
						);
						if (page.items.length >= MAX_CONNECTIONS) throw forbidden("chat-sdk: connection limit");
						if (await tx.get(bots, { bot })) throw forbidden("chat-sdk: already connected");
						tx.put(bots, { bot, thing });
					}
					if (data.status.mode === "pair") tx.delete(grants, { thing });
					if (previous?.data.session !== data.session) tx.delete(cards, { thing });
					else if (data.status.mode === "paused") {
						// Don't contact Telegram during a pause. Retire these buttons on resume.
						const old = await tx.get(cards, { thing });
						if (old) tx.put(cards, { thing, cards: old.cards.map((card) => ({ ...card, nonce: "" })) });
					}
					tx.put(rows, { thing, workspace: data.workspace, data });
					return null;
				}, ctx),
			remove: (key, ctx) =>
				self.tx(async (tx) => {
					const previous = await tx.get(rows, key);
					if (previous) {
						tx.delete(bots, { bot: previous.data.status.bot });
						tx.delete(grants, key);
						tx.delete(cards, key);
						tx.delete(rows, key);
					}
					return null;
				}, ctx),
		};
	});
}
