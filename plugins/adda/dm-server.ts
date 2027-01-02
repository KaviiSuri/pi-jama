import {
	type AdmitSelf,
	allow,
	arr,
	bool,
	type Caller,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	eq,
	type FacetHost,
	forbidden,
	type JsonValue,
	method,
	nullable,
	obj,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	queries,
	query,
	RolePlaces,
	str,
	type ThingId,
	until,
	type Watchable,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { People, Things, WorkspaceKindOf, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { adda, Channel, Log, Space } from "./contract.ts";
import { Contact, Direct, DM } from "./dm.ts";
import type { PrivateTarget } from "./external.ts";
import { GroupDM } from "./group.ts";
import { Roster, serveGroups } from "./group-server.ts";

// Two directional rows in one transaction. The person/peer key is global across spaces.
const columns = {
	workspace: WorkspaceId,
	person: PersonId,
	peer: PersonId,
	name: str(),
	granted: bool(),
	ready: bool(),
};
const Pairs = adda.table("pairs", {
	version: 1,
	columns,
	key: ["person", "peer"],
	indexes: { room: ["workspace", "person"] },
});
const key = obj({ person: PersonId, peer: PersonId });
const Store = adda.local("dm-store", {
	version: 1,
	params: {},
	members: {
		rows: queries(obj(columns), { mine: obj({ person: PersonId }), room: obj({ workspace: WorkspaceId }) }),
		lookup: method(key, nullable(WorkspaceId)),
		bind: method(obj({ workspace: WorkspaceId, first: Contact, second: Contact })),
		markGranted: method(obj({ workspace: WorkspaceId, person: PersonId, peer: PersonId })),
		clear: method(obj({ workspace: WorkspaceId })),
	},
});
const Pair = adda.local("dm-pair", {
	version: 1,
	params: { workspace: WorkspaceId },
	members: { members: arr(obj(columns)) },
});
const unavailable = () => forbidden("Direct message unavailable");
const source = { kind: "plugin" as const, plugin: adda.name };
export function serveDM(host: FacetHost<PiRoamPrincipal>) {
	serveGroups(host);
	host.serve(Store, (_, self) => {
		const rows = self.table(Pairs);
		return {
			rows: self.queries(
				rows,
				{ reads: ["workspace", "person", "peer", "name", "granted", "ready"], map: (r) => r },
				{
					mine: ({ person }: { person: PersonId }) => query(Pairs).where((r) => eq(r.person, person)),
					room: ({ workspace }: { workspace: WorkspaceId }) =>
						query(Pairs).where((r) => eq(r.workspace, workspace)),
				},
			),
			lookup: (args, c) => self.tx(async (tx) => (await tx.get(rows, args))?.workspace ?? null, c),
			bind: ({ workspace, first, second }, c) =>
				self.tx(async (tx) => {
					if (await tx.get(rows, { person: first.person, peer: second.person })) throw unavailable();
					tx.put(rows, {
						workspace,
						granted: false,
						ready: false,
						person: first.person,
						peer: second.person,
						name: second.name,
					});
					tx.put(rows, {
						workspace,
						granted: false,
						ready: false,
						person: second.person,
						peer: first.person,
						name: first.name,
					});
					return null;
				}, c),
			markGranted: ({ workspace, person, peer }, c) =>
				self.tx(async (tx) => {
					const other = await tx.get(rows, { person: peer, peer: person });
					if (other?.workspace !== workspace) throw unavailable();
					tx.update(rows, { person, peer }, { granted: true, ready: other.granted });
					if (other.granted) tx.update(rows, { person: peer, peer: person }, { ready: true });
					return null;
				}, c),
			clear: ({ workspace }, c) =>
				self.tx(async (tx) => {
					tx.deleteWhere(rows, (r) => eq(r.workspace, workspace));
					return null;
				}, c),
		};
	});
	host.serve(Pair, ({ workspace }, self) => {
		const found = self.liveQuery(self.get(Store, {}).rows.room, { workspace }, { first: 2 });
		return { members: self.derive([found], ([page]) => [...page.rows]) };
	});
	workspaceServer(host, DM, {
		making: async ({ workspace, input, by }, c) => {
			if (by.kind !== "plugin" || by.plugin !== adda.name) throw unavailable();
			await (await c.get(Store, {})).bind({ workspace, ...input }, c);
			return { private: true, things: [{ kind: Log, name: "Messages", fixed: true, input: {} }] };
		},
		// Pi persists this job with the new private workspace. It survives a dropped
		// client or restart. Never replay completed grants, even if the role was revoked.
		made: async ({ workspace }, c) => {
			const store = await c.get(Store, {});
			const place = await c.get(Workspace, { workspace });
			const pair = await c.get(Pair, { workspace });
			for (const { person, peer, granted } of pair.members.value) {
				if (granted) continue;
				await place.setRole!({ party: { kind: "person", person }, role: "participant" }, c);
				await store.markGranted({ workspace, person, peer }, c);
			}
		},
		deleted: async (workspace, c) => {
			await (await c.get(Store, {})).clear({ workspace }, c);
		},
	});
	// Serialize opposite-direction requests across principals, but never share an authorization decision.
	const opening = new Map<string, Promise<unknown>>();
	host.serve(
		Direct,
		(_, __, { person }, self) => {
			const mine = self.list("mine", [[self.get(Store, {}).rows.mine, { person }]]).value;
			const visible = self.get(RolePlaces, {
				under: PI_WORKSPACE,
				kind: DM.name,
				containers: false,
				makes: "",
				activity: false,
			}).list;
			return {
				rooms: self.derive([mine, visible], ([list, places]) => {
					const allowed = new Set(places.rows.map((p) => p.workspace));
					return list.rows
						.filter((r) => r.ready && allowed.has(r.workspace))
						.map(({ workspace, peer, name }) => ({ workspace, peer, name }));
				}),
				open: async ({ scope, peer }, c) => {
					if (peer === person) throw unavailable();
					const id = JSON.stringify([person, peer].sort());
					const run = (opening.get(id) ?? Promise.resolve())
						.catch(() => {})
						.then(() => open(person, peer, scope, c));
					opening.set(id, run);
					try {
						return await run;
					} finally {
						if (opening.get(id) === run) opening.delete(id);
					}
				},
			};
		},
		{ admit: (_, p) => constant(p.kind === "person" ? allow({ person: p.person }) : deny("People only")) },
	);
}
async function open(person: PersonId, peer: PersonId, scope: WorkspaceId, c: Ctx<PiRoamPrincipal>) {
	const things = await c.get(Things, {});
	const present = async (workspace: WorkspaceId) => {
		const answers = await Promise.all(
			[person, peer].map((id) =>
				things.answerOf({ workspace, thing: workspace, callerKey: callerKeyOf({ kind: "person", person: id }) }, c),
			),
		);
		if (!answers.every((a) => a?.ticks.includes("present"))) throw unavailable();
		return (await c.get(WorkspaceKindOf, { workspace })).kind.value;
	};
	const kind = await present(scope);
	if (kind !== Channel.name && kind !== Space.name) throw unavailable();
	const known = await (await c.get(Store, {})).lookup({ person, peer }, c);
	if (known) return ready(known);
	async function ready(workspace: WorkspaceId) {
		const pair = await c.get(Pair, { workspace });
		const members = await until(pair.members, (m) => m.length === 0 || m.every((r) => r.ready), c);
		if (members.length !== 2 || (await present(workspace)) !== DM.name) throw unavailable();
		return workspace;
	}
	const people = await c.get(People, {});
	const contact = async (person: PersonId) => {
		const found = await people.named({ person }, c);
		if (!found) throw unavailable();
		return { person, name: found.name };
	};
	const { workspace } = await things.makeWorkspace(
		{
			kind: DM.name,
			workspace: await things.pi({}, c),
			name: "Direct message",
			input: { first: await contact(person), second: await contact(peer) },
			by: source,
		},
		c,
	);
	return ready(workspace);
}

// Native Private still admits inherited admins. An Adda DM also requires membership
// of its immutable pair or group. Missing metadata never falls through to a public room.
export function logAccess(self: AdmitSelf, workspace: WorkspaceId, caller: Caller) {
	const kind = self.get(WorkspaceKindOf, { workspace }).kind;
	const pair = self.get(Pair, { workspace }).members;
	const group = self.get(Roster, { workspace }).members;
	const allowed = self.derive(
		[kind, pair, group],
		([type, rows, members]) =>
			(type === GroupDM.name &&
				caller.kind === "person" &&
				members.some((r) => r.ready && r.person === caller.person)) ||
			type === Channel.name ||
			(type === DM.name && caller.kind === "person" && rows.some((r) => r.ready && r.person === caller.person)),
	);
	return {
		allowed,
		page: <T extends JsonValue>(rows: Watchable<{ rows: readonly T[] }>) =>
			self.derive([allowed, rows], ([ok, page]) => (ok ? page.rows.toReversed() : [])),
		check: () => {
			if (!allowed.value) throw unavailable();
		},
	};
}

// Private bot context requires the actual pair, not just an inherited Admin tick.
export async function checkPair(
	{ workspace, person, thing, selection: { peer } }: PrivateTarget,
	c: Ctx<PiRoamPrincipal>,
) {
	const pair = (await c.get(Pair, { workspace })).members.value;
	if ((await c.get(WorkspaceKindOf, { workspace })).kind.value !== DM.name || person === peer || pair.length !== 2)
		throw unavailable();
	const things = await c.get(Things, {});
	for (const id of [person, peer]) {
		if (!pair.some((r) => r.ready && r.person === id && r.peer === (id === person ? peer : person)))
			throw unavailable();
		const answer = await things.answerOf(
			{ workspace, thing, callerKey: callerKeyOf({ kind: "person", person: id }) },
			c,
		);
		if (answer?.kind !== Log.name || answer.depth !== 0 || !answer.ticks.includes(id === person ? "write" : "read"))
			throw unavailable();
	}
}

// The local bot adapter must not treat an unknown/private room as a channel,
// even if a caller supplies the Log id of another room. Pair selection is
// independently checked again against its exact history by History.reply.
export async function checkBotRoom(
	{
		workspace,
		thing,
		person,
		selection,
	}: { workspace: WorkspaceId; thing: ThingId; person: PersonId; selection?: unknown },
	c: Ctx<PiRoamPrincipal>,
) {
	const kind = (await c.get(WorkspaceKindOf, { workspace })).kind.value;
	if (kind !== (selection ? DM.name : Channel.name)) throw unavailable();
	const answer = await (await c.get(Things, {})).answerOf(
		{ workspace, thing, callerKey: callerKeyOf({ kind: "person", person }) },
		c,
	);
	if (answer?.kind !== Log.name || answer.depth !== 0 || !answer.ticks.includes("write")) throw unavailable();
}
