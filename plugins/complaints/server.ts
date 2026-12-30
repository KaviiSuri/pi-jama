// The box on the server: one table, written by the sessions' agents, read by the owner's page and by whichever agent is
// asked to look into it.
import {
	allow,
	and,
	arr,
	constant,
	defineFacet,
	deny,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	gt,
	int,
	lte,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner, ServerRuntime, serveSelections, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import type { Root } from "../../lib/option-server.ts";
import {
	Box,
	Complaint,
	ComplaintPages,
	ComplaintsPage,
	ComplaintTools,
	Desk,
	FIXED,
	groupsOf,
	keyOf,
	SWITCHES,
} from "./contract.ts";
import { complaintsPlugin } from "./plugin.ts";

const Switches = complaintsPlugin.thingValue(ComplaintTools, "switches", switchesValue(SWITCHES));

const Rows = complaintsPlugin.table("complaints", {
	version: 1,
	columns: {
		// A UUIDv7: in the order they came in.
		id: str(),
		key: str(),
		about: str(),
		problem: str(),
		cost: str<Complaint["cost"]>(),
		idea: str(),
		session: SessionId,
		chat: str(),
		place: str(),
		at: EpochMs,
		fixedAt: int(),
	},
	key: ["id"],
	indexes: { by_fixed: ["fixedAt", "id"], by_key: ["key", "id"] },
});

/** How many the page and the agents' list look at: the newest open ones, and the ones fixed last. */
const OPEN = 500;
const DONE = 200;
/** How many complaints of a group an agent is given in full. */
const LATEST = 5;

const Store = complaintsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		rows: queries(Complaint, { open: obj({}), fixed: obj({}) }),
		put: method(Complaint),
		all: method(obj({}), arr(Complaint)),
		fix: method(obj(FIXED)),
		reopen: method(obj({ about: str() })),
	},
});

const newestOpen = () =>
	query(Rows)
		.where((row) => eq(row.fixedAt, 0))
		.orderBy((row) => row.id, "desc");

function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const rows = self.table(Rows);
		return {
			rows: self.queries(
				rows,
				{
					map: ({ key: _key, ...row }) => row,
					reads: ["id", "about", "problem", "cost", "idea", "session", "chat", "place", "at", "fixedAt"],
				},
				{
					open: (_args: Record<string, never>) => newestOpen(),
					fixed: (_args: Record<string, never>) =>
						query(Rows)
							.where((row) => gt(row.fixedAt, 0))
							.orderBy((row) => row.fixedAt, "desc"),
				},
			),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, { ...row, key: keyOf(row.about) });
					return null;
				}, ctx),
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const page = await tx.page(rows, newestOpen(), OPEN);
					return page.items.map(({ key: _key, ...row }) => row);
				}, ctx),
			fix: ({ about, seen }, ctx) =>
				self.tx(async (tx) => {
					tx.updateWhere(rows, (row) => and(eq(row.key, keyOf(about)), eq(row.fixedAt, 0), lte(row.id, seen)), {
						fixedAt: epochNow(),
					});
					return null;
				}, ctx),
			reopen: ({ about }, ctx) =>
				self.tx(async (tx) => {
					const key = keyOf(about);
					const last = query(Rows)
						.where((row) => and(eq(row.key, key), gt(row.fixedAt, 0)))
						.orderBy((row) => row.fixedAt, "desc");
					const [row] = (await tx.page(rows, last, 1)).items;
					if (row === undefined) return null;
					const { fixedAt } = row;
					tx.updateWhere(rows, (each) => and(eq(each.key, key), eq(each.fixedAt, fixedAt)), { fixedAt: 0 });
					return null;
				}, ctx),
		};
	});
}

const infoOf = async (workspace: WorkspaceId, root: Root) =>
	until((await root.get(Workspace, { workspace })).info, () => true, root);

function serveBox(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, ComplaintsPage, { implement: () => ({}) });
	host.serve(
		Box,
		(_params, _principal, _admitted, self) => {
			const store = self.get(Store, {});
			const open = self.liveQuery(store.rows.open, {}, { first: OPEN });
			const fixed = self.liveQuery(store.rows.fixed, {}, { first: DONE });
			return {
				open: self.derive([open], ([now]) => now.rows),
				fixed: self.derive([fixed], ([now]) => now.rows),
				fix: (args, ctx) => store.fix(args, ctx),
				reopen: (args, ctx) => store.reopen(args, ctx),
			};
		},
		{ admit: admitOwner },
	);
}

function serveDesk(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Desk,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(Store, {});
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			return {
				complain: ({ about, problem, cost, idea = "" }, ctx) =>
					runtime.value.host.root(async (root) => {
						const chat = await infoOf(session, root);
						const { parent } = chat;
						// Right below Pi it is in no place that has a name for people.
						const place =
							parent === null || parent === (await things.pi({}, root)) ? "" : (await infoOf(parent, root)).name;
						const row = { about: about.trim(), problem, cost, idea, session, chat: chat.name, place };
						await store.put({ ...row, id: uuidv7(), at: epochNow(), fixedAt: 0 }, root);
						return null;
					}, ctx),
				list: async (_args, ctx) => ({
					complaints: groupsOf(await store.all({}, ctx)).map(({ about, complaints, chats, worst }) => ({
						about,
						times: complaints.length,
						chats,
						worst,
						seen: complaints[0]!.id,
						latest: complaints
							.slice(0, LATEST)
							.map(({ problem, idea, cost, chat, at }) => ({ problem, idea, cost, chat, at })),
					})),
				}),
				fix: (args, ctx) => store.fix(args, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("complaints: a session's own agents only"),
				),
		},
	);
}

export default defineFacet((host) => {
	serveSelections(host, [ComplaintPages]);
	serveStore(host);
	serveBox(host);
	serveDesk(host);
	serveToolSwitches(host, ComplaintTools, SWITCHES, Switches);
});
