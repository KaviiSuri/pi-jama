import {
	allow,
	arr,
	bool,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	eq,
	type FacetHost,
	forbidden,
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
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { People, Things, WorkspaceKindOf, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { adda, Channel, Log, Space } from "./contract.ts";
import { GroupDM, Groups, groupLimit, Participants } from "./group.ts";

const columns = {
	person: PersonId,
	roster: str(),
	workspace: WorkspaceId,
	name: str(),
	started: bool(),
	ready: bool(),
};
const Members = adda.table("group-members", {
	version: 1,
	columns,
	key: ["person", "roster"],
	indexes: { room: ["workspace", "person"] },
});
const room = obj({ workspace: WorkspaceId });
const key = obj({ person: PersonId, roster: str() });
const Store = adda.local("group-store", {
	version: 1,
	params: {},
	members: {
		rows: queries(obj(columns), { mine: obj({ person: PersonId }), room }),
		lookup: method(key, nullable(WorkspaceId)),
		bind: method(obj({ workspace: WorkspaceId, members: Participants })),
		claim: method(obj({ workspace: WorkspaceId, person: PersonId, roster: str() }), bool()),
		finish: method(room),
		clear: method(room),
	},
});
export const Roster = adda.local("group-roster", {
	version: 1,
	params: { workspace: WorkspaceId },
	members: { members: arr(obj(columns)) },
});
const unavailable = () => forbidden("Group unavailable");
const by = { kind: "plugin" as const, plugin: adda.name };
export function serveGroups(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_, self) => {
		const rows = self.table(Members);
		return {
			rows: self.queries(
				rows,
				{ reads: ["person", "roster", "workspace", "name", "started", "ready"], map: (r) => r },
				{
					mine: ({ person }: { person: PersonId }) => query(Members).where((r) => eq(r.person, person)),
					room: ({ workspace }: { workspace: WorkspaceId }) =>
						query(Members).where((r) => eq(r.workspace, workspace)),
				},
			),
			lookup: (args, c) => self.tx(async (tx) => (await tx.get(rows, args))?.workspace ?? null, c),
			bind: ({ workspace, members }, c) =>
				self.tx(async (tx) => {
					const ids = members.map((m) => m.person).sort();
					const roster = JSON.stringify(ids);
					if (new Set(ids).size !== ids.length || (await tx.get(rows, { person: ids[0]!, roster })))
						throw unavailable();
					for (const { person } of members) {
						const name = members
							.filter((m) => m.person !== person)
							.map((m) => m.name)
							.join(", ");
						tx.put(rows, { person, roster, workspace, name, started: false, ready: false });
					}
					return null;
				}, c),
			// Persist intent *before* the native grant. A replay must never undo an
			// explicit removal, even after a crash between two different stores.
			claim: ({ workspace, ...key }, c) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, key);
					if (row?.workspace !== workspace) throw unavailable();
					if (row.started) return false;
					tx.update(rows, key, { started: true });
					return true;
				}, c),
			finish: ({ workspace }, c) =>
				self.tx(async (tx) => {
					const page = await tx.page(
						rows,
						query(Members).where((r) => eq(r.workspace, workspace)),
						groupLimit,
					);
					for (const { person, roster } of page.items) tx.update(rows, { person, roster }, { ready: true });
					return null;
				}, c),
			clear: ({ workspace }, c) =>
				self.tx(async (tx) => {
					tx.deleteWhere(rows, (r) => eq(r.workspace, workspace));
					return null;
				}, c),
		};
	});
	host.serve(Roster, ({ workspace }, self) => {
		const found = self.liveQuery(self.get(Store, {}).rows.room, { workspace }, { first: groupLimit });
		return { members: self.derive([found], ([page]) => [...page.rows]) };
	});
	workspaceServer(host, GroupDM, {
		making: async ({ workspace, input, by: source }, c) => {
			if (source.kind !== "plugin" || source.plugin !== adda.name) throw unavailable();
			await (await c.get(Store, {})).bind({ workspace, members: input.members }, c);
			return {
				private: true,
				things: [{ kind: Log, name: "Messages", fixed: true, input: {} }],
				requires: input.members.map(({ person }) => ({
					kind: "answer" as const,
					workspace: input.scope,
					thing: input.scope as unknown as ThingId,
					caller: { kind: "person" as const, person },
					tick: "present",
				})),
			};
		},
		made: async ({ workspace }, c) => {
			const store = await c.get(Store, {});
			const place = await c.get(Workspace, { workspace });
			const rows = (await c.get(Roster, { workspace })).members.value;
			for (const { person, roster } of rows)
				if (await store.claim({ workspace, person, roster }, c))
					await place.setRole!({ party: { kind: "person", person }, role: "participant" }, c);
			await store.finish({ workspace }, c);
		},
		deleted: async (workspace, c) => {
			await (await c.get(Store, {})).clear({ workspace }, c);
		},
	});
	const opening = new Map<string, Promise<unknown>>();
	host.serve(
		Groups,
		(_, __, { person }, self) => {
			const mine = self.list("mine", [[self.get(Store, {}).rows.mine, { person }]]).value;
			const visible = self.get(RolePlaces, {
				under: PI_WORKSPACE,
				kind: GroupDM.name,
				containers: false,
				makes: "",
				activity: false,
			}).list;
			return {
				rooms: self.derive([mine, visible], ([list, places]) => {
					const active = new Set(places.rows.map((p) => p.workspace));
					return list.rows
						.filter((r) => r.ready && active.has(r.workspace))
						.map(({ workspace, name }) => ({ workspace, name }));
				}),
				open: async ({ scope, peers }, c) => {
					const ids = [person, ...peers].sort();
					if (new Set(ids).size !== ids.length) throw unavailable();
					const roster = JSON.stringify(ids);
					const run = (opening.get(roster) ?? Promise.resolve()).catch(() => {}).then(() => open(ids, scope, c));
					opening.set(roster, run);
					try {
						return await run;
					} finally {
						if (opening.get(roster) === run) opening.delete(roster);
					}
				},
			};
		},
		{ admit: (_, p) => constant(p.kind === "person" ? allow({ person: p.person }) : deny("People only")) },
	);
}
async function open(ids: PersonId[], scope: WorkspaceId, c: Ctx<PiRoamPrincipal>) {
	const things = await c.get(Things, {});
	const check = async (workspace: WorkspaceId) => {
		const answers = await Promise.all(
			ids.map((person) =>
				things.answerOf({ workspace, thing: workspace, callerKey: callerKeyOf({ kind: "person", person }) }, c),
			),
		);
		if (!answers.every((a) => a?.ticks.includes("present"))) throw unavailable();
		return (await c.get(WorkspaceKindOf, { workspace })).kind.value;
	};
	const kind = await check(scope);
	if (kind !== Channel.name && kind !== Space.name) throw unavailable();
	const roster = JSON.stringify(ids);
	const known = await (await c.get(Store, {})).lookup({ person: ids[0]!, roster }, c);
	let workspace = known;
	if (!workspace) {
		const people = await c.get(People, {});
		const members = await Promise.all(
			ids.map(async (person) => {
				const found = await people.named({ person }, c);
				if (!found) throw unavailable();
				return { person, name: found.name };
			}),
		);
		workspace = (
			await things.makeWorkspace(
				{
					kind: GroupDM.name,
					workspace: await things.pi({}, c),
					name: "Group message",
					input: { scope, members },
					by,
				},
				c,
			)
		).workspace;
	}
	const group = await c.get(Roster, { workspace });
	const rows = await until(group.members, (list) => list.every((r) => r.ready), c);
	if (rows.length !== ids.length || rows.some((r) => r.roster !== roster) || (await check(workspace)) !== GroupDM.name)
		throw unavailable();
	return workspace;
}
