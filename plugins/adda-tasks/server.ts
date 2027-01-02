import {
	allow,
	constant,
	defineFacet,
	deny,
	eq,
	forbidden,
	idOf,
	int,
	method,
	obj,
	queries,
	query,
	RolePlaces,
	ThingId,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { givesTo } from "@earendil-works/pi-roam/v1/server";
import { Log } from "../adda/contract.ts";
import { logAccess } from "../adda/dm-server.ts";
import { ExternalReplies } from "../adda/external.ts";
import { BoardKind } from "../board/contract.ts";
import { bridge, DiscussionTasks, target, tasks } from "./contract.ts";

const columns = { thing: ThingId, ...target, root: int() };
const Links = bridge.table("links", { version: 1, columns, key: ["thing", "root", "task"] });
const Store = bridge.local("store", {
	version: 1,
	params: {},
	members: { rows: queries(obj(columns), { room: obj({ thing: ThingId }) }), put: method(obj(columns)) },
});
const unavailable = () => forbidden("Discussion or task unavailable");
export default defineFacet((host) => {
	host.serve(Store, (_, self) => {
		const links = self.table(Links);
		return {
			rows: self.queries(
				links,
				{ reads: ["thing", "root", "task"], map: (r) => r },
				{ room: ({ thing }: { thing: ThingId }) => query(Links).where((r) => eq(r.thing, thing)) },
			),
			put: (key, c) =>
				self.tx(async (tx) => {
					tx.put(links, key);
					return null;
				}, c),
		};
	});
	host.serve(
		DiscussionTasks,
		({ workspace }, principal, { thing }, self) => {
			if (principal.kind !== "person") throw unavailable();
			const store = self.get(Store, {});
			const rows = self.list("links", [[store.rows.room, { thing }]]).value;
			const places = self.get(RolePlaces, tasks).list;
			const grants = givesTo(self, workspace, principal);
			const { allowed } = logAccess(self, workspace, principal);
			return {
				// TaskNotes admission is native presence at the task. Join here, not in
				// the browser: inaccessible tasks must not even contribute to a count.
				links: self.derive([rows, places, allowed, grants], ([all, visible, ok, access]) => {
					if (!ok || !access[thing]?.ticks.includes("read")) return [];
					const present = new Set(visible.rows.map((r) => r.workspace));
					return all.rows.filter((r) => present.has(r.task)).map(({ task, root }) => ({ task, root }));
				}),
				link: async ({ root, task }, c) => {
					const check = async () => {
						const visible = await until(places, () => true, c);
						if (
							!allowed.value ||
							!grants.value[thing]?.ticks.includes("write") ||
							!visible.rows.some((p) => p.workspace === task)
						)
							throw unavailable();
					};
					await check();
					const list = await c.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
					const fixed = (await until(list.list, () => true, c)).rows.find((r) => r.fixed);
					const board = fixed && idOf(BoardKind, fixed);
					if (!board) throw unavailable();
					const ref = await c.get(BoardKind.contract, { workspace: task, thing: board });
					if (!withTicks(ref, "write")) throw unavailable();
					// The local root lookup rejects nonexistent roots. Never put its result on the link.
					await (await c.get(ExternalReplies, {})).root({ thing, root }, c);
					await check();
					if (!withTicks(ref, "write")) throw unavailable();
					return store.put({ thing, task, root }, c);
				},
			};
		},
		{
			admit: ({ workspace }, principal, self) => {
				const denied = deny("Discussion unavailable");
				if (principal.kind !== "person") return constant(denied);
				const { allowed } = logAccess(self, workspace, principal);
				return self.derive([allowed, givesTo(self, workspace, principal)], ([ok, answers]) => {
					if (ok)
						for (const [thing, row] of Object.entries(answers))
							if (row.depth === 0 && row.kind === Log.name && row.ticks.includes("read"))
								return allow({ thing: thing as ThingId });
					return denied;
				});
			},
		},
	);
});
