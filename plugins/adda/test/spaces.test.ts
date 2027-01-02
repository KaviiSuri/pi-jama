import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as ctx,
	idOf,
	NO_KIND,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RolePlaces,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log, Space } from "../contract.ts";

type Root = Ctx<PiRoamPrincipal>;
it(
	"space roles follow channels across restart; privacy and revocation close live history",
	{ timeout: 25000 },
	async (t) => {
		let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
		t.after(() => server.close(ctx));
		const admin = await owner(server, ctx);
		const peer = await person(server, { name: "Ann" }, ctx);
		const denied = await person(server, { name: "Pat" }, ctx);
		const run = async <T>(who: PagePerson, f: (c: Root) => Promise<T>) =>
			(await server.client(who, ctx)).root(f, ctx);
		const create = (workspace: WorkspaceId, kind: typeof Space.name, name: string) =>
			run(
				admin,
				async (c) =>
					(await (await c.get(Workspace, { workspace })).makeWorkspace!({ kind, name, input: {} }, c)).workspace,
			);
		const space = await create(PI_WORKSPACE, Space.name, "Studio");
		const party = { kind: "person" as const, person: peer.person };
		const grant = (workspace: WorkspaceId) =>
			run(admin, async (c) => (await c.get(Workspace, { workspace })).setRole!({ party, role: "participant" }, c));
		const revoke = (workspace: WorkspaceId) =>
			run(admin, async (c) => (await c.get(Workspace, { workspace })).unsetRole!({ party }, c));
		const other = await create(PI_WORKSPACE, Space.name, "Books");
		await grant(other);
		await grant(space);
		const workspace = await create(space, Channel.name, "general");
		const thing = await run(admin, async (c) => {
			const list = await c.get(ThingsList, { workspace, kind: NO_KIND, from: "here" });
			const { rows } = await until(list.list, (l) => l.rows.length > 0, within("fixed log", c));
			return idOf(Log, rows[0]!)!;
		});
		const log = (c: Root) => c.get(Log.contract, { workspace, thing });
		const places = (c: Root, kind: string) =>
			c.get(RolePlaces, { under: PI_WORKSPACE, kind, containers: false, makes: "", activity: false });
		const inaccessible = async (c: Root) => {
			await assert.rejects(log(c));
			const list = await places(c, Channel.name);
			assert.equal((await until(list.list, () => true, within("no channels", c))).rows.length, 0);
		};
		await run(denied, async (c) => {
			await assert.rejects(log(c));
			await assert.rejects(places(c, Channel.name), { code: "forbidden" });
		});
		await run(peer, async (c) => {
			const parent = await c.get(Workspace, { workspace: space });
			assert.equal(parent.setRole, undefined);
			assert.equal(parent.makeWorkspace, undefined);
			const list = await places(c, Channel.name);
			const { rows } = await until(list.list, (l) => l.rows.length === 1, within("inherited", c));
			assert.equal(rows[0]?.role, "participant");
			assert.ok(rows[0]?.path.some((p) => p.workspace === space));
			await withTicks(await log(c), "write")!.send({ text: "before", request: "one" }, c);
		});
		server = await server.restart(ctx);
		const lose = async (change: () => Promise<unknown>) =>
			run(peer, async (c) => {
				const list = await places(c, Channel.name);
				await until(list.list, (l) => l.rows.length === 1, within("visible", c));
				const ref = await log(c);
				const held = withTicks(ref, "write")!;
				await until(held.latest, (l) => l[0]?.text === "before", within("history", c));
				await change();
				await until(list.list, (l) => !l.rows.length, within("removed from sidebar", c));
				await until(
					ref.state,
					(s) => s.kind === "ended" || (s.kind === "failed" && s.cause.kind === "denied"),
					within("lost access", c),
				);
				await assert.rejects(held.older({ before: 2 }, c));
				await assert.rejects(held.send({ text: "denied", request: "two" }, c));
			});
		const privacy = (value: boolean) =>
			run(admin, async (c) => (await c.get(Workspace, { workspace })).setPrivate!({ private: value }, c));
		await lose(() => privacy(true));
		await run(peer, inaccessible);
		await privacy(false);
		await lose(() => revoke(space));
		await run(peer, inaccessible);
		await grant(workspace);
		await run(peer, async (c) => {
			const list = await places(c, Space.name);
			assert.deepEqual(
				(await until(list.list, () => true, within("direct grant only", c))).rows.map((r) => r.workspace),
				[other],
			);
		});
		await lose(() => revoke(workspace));
		await run(peer, inaccessible);
	},
);
