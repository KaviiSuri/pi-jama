import {
	allow,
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
	type Self,
	str,
	type Watchable,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { People, ServerRuntime, Things, WorkspaceKindOf, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { adda, Channel, Log, Space } from "./contract.ts";
import { Contact, Direct, DM } from "./dm.ts";

// Two directional rows in one transaction. The person/peer key is global across spaces.
const columns = { workspace: WorkspaceId, person: PersonId, peer: PersonId, name: str() };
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
		clear: method(obj({ workspace: WorkspaceId })),
	},
});
const unavailable = () => forbidden("Direct message unavailable");
const source = { kind: "plugin" as const, plugin: adda.name };
export function serveDM(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_, self) => {
		const rows = self.table(Pairs);
		return {
			rows: self.queries(
				rows,
				{ reads: ["workspace", "person", "peer", "name"], map: (r) => r },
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
					tx.put(rows, { workspace, person: first.person, peer: second.person, name: second.name });
					tx.put(rows, { workspace, person: second.person, peer: first.person, name: first.name });
					return null;
				}, c),
			clear: ({ workspace }, c) =>
				self.tx(async (tx) => {
					tx.deleteWhere(rows, (r) => eq(r.workspace, workspace));
					return null;
				}, c),
		};
	});
	workspaceServer(host, DM, {
		making: async ({ workspace, input, by }, c) => {
			if (by.kind !== "plugin" || by.plugin !== adda.name) throw unavailable();
			await (await c.get(Store, {})).bind({ workspace, ...input }, c);
			return { private: true, things: [{ kind: Log, name: "Messages", fixed: true, input: {} }] };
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
			const runtime = self.registry(ServerRuntime);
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
						.filter((r) => allowed.has(r.workspace))
						.map(({ workspace, peer, name }) => ({ workspace, peer, name }));
				}),
				open: async ({ scope, peer }, c) => {
					if (peer === person) throw unavailable();
					const id = JSON.stringify([person, peer].sort());
					const run = (opening.get(id) ?? Promise.resolve())
						.catch(() => {})
						.then(() =>
							open(person, peer, scope, c, (workspace) =>
								runtime.value.host.root(async (root) => {
									const place = await root.get(Workspace, { workspace });
									for (const id of [person, peer])
										await place.setRole!(
											{ party: { kind: "person", person: id }, role: "participant" },
											root,
										);
								}, c),
							),
						);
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
async function open(
	person: PersonId,
	peer: PersonId,
	scope: WorkspaceId,
	c: Ctx<PiRoamPrincipal>,
	grant: (workspace: WorkspaceId) => Promise<void>,
) {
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
	if (known) {
		if ((await present(known)) !== DM.name) throw unavailable();
		return known;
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
	await grant(workspace);
	return workspace;
}

// Native Private still admits inherited admins. An Adda DM also requires membership
// of its immutable pair. Missing metadata never falls through to a public room.
export function logAccess(self: Self<PiRoamPrincipal>, workspace: WorkspaceId, caller: Caller) {
	const kind = self.get(WorkspaceKindOf, { workspace }).kind;
	const pair = self.liveQuery(self.get(Store, {}).rows.room, { workspace }, { first: 2 });
	const allowed = self.derive(
		[kind, pair],
		([type, rows]) =>
			type === Channel.name ||
			(type === DM.name && caller.kind === "person" && rows.rows.some((r) => r.person === caller.person)),
	);
	return {
		page: <T extends JsonValue>(rows: Watchable<{ rows: readonly T[] }>) =>
			self.derive([allowed, rows], ([ok, page]) => (ok ? page.rows.toReversed() : [])),
		check: () => {
			if (!allowed.value) throw unavailable();
		},
	};
}
