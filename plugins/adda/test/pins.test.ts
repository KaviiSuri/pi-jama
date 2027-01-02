import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as ctx,
	idOf,
	PI_WORKSPACE,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log, pageSize } from "../contract.ts";
import { Direct } from "../dm.ts";
import { messageRoute, seek } from "../message-route.ts";
import { Pins, pinLimit } from "../pins.ts";

it(
	"pins are shared by channel readers, editable by writers and independently revocable",
	{ timeout: 22000 },
	async (t) => {
		let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
		t.after(() => server.close(ctx));
		const admin = await owner(server, ctx);
		const { workspace, other, thing } = await (await server.client(admin, ctx)).root(async (c) => {
			const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
			const create = async (name: string) =>
				(await pi.makeWorkspace!({ kind: Channel.name, name, input: {} }, c)).workspace;
			const workspace = await create("general");
			const other = await create("studio");
			const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
			const thing = idOf(Log, (await until(list.list, (l) => l.rows.length > 0, within("messages", c))).rows[0]!)!;
			const writer = withTicks(await c.get(Log.contract, { workspace, thing }), "write")!;
			for (let i = 1; i <= Math.max(pageSize, pinLimit) + 1; i++)
				await writer.send({ request: `post${i}`, text: `Minute ${i}` }, c);
			return { workspace, other, thing };
		}, ctx);
		const peer = await person(server, { name: "Ann", in: [workspace], role: "participant" }, ctx);
		const viewer = await person(server, { name: "Pat", in: [workspace], role: "viewer" }, ctx);
		const pin = { root: 1, active: true };
		await (await server.client(viewer, ctx)).root(async (v) => {
			const read = await v.get(Pins, { workspace });
			assert.equal(read.set, undefined);
			await assert.rejects(v.get(Pins, { workspace: other }));
			await (await server.client(peer, ctx)).root(async (p) => {
				const dm = await (await p.get(Direct, {})).open({ scope: workspace, peer: admin.person }, p);
				await assert.rejects(p.get(Pins, { workspace: dm }));
				const pins = withTicks(await p.get(Pins, { workspace }), "write")!;
				await assert.rejects(pins.set({ ...pin, root: 9999 }, p));
				await Promise.all([pins.set(pin, p), pins.set(pin, p)]);
			}, ctx);
			assert.deepEqual(await until(read.items, (r) => r.length > 0, within("pin visible", v)), [{ root: 1 }]);
			assert.deepEqual(await read.previews({}, v), [{ root: 1, name: admin.name, excerpt: "Minute 1" }]);
		}, ctx);
		server = await server.restart(ctx);
		await (await server.client(admin, ctx)).root(async (c) => {
			const elsewhere = withTicks(await c.get(Pins, { workspace: other }), "write")!;
			assert.deepEqual(await elsewhere.previews({}, c), []);
			await assert.rejects(elsewhere.set(pin, c));
			const pins = withTicks(await c.get(Pins, { workspace }), "write")!;
			const [item] = await until(pins.items, (r) => r.length === 1, within("restored", c));
			const route = messageRoute.format({ root: item!.root, reply: 0 });
			const reader = withTicks(await c.get(Log.contract, { workspace, thing }), "read")!;
			assert.equal((await seek(reader, messageRoute.parse(route)!.value!, c))?.post.text, "Minute 1");
			const place = await c.get(Workspace, { workspace });
			await (await server.client(peer, ctx)).root(async (p) => {
				const ref = await p.get(Pins, { workspace });
				const set = withTicks(ref, "write")!.set;
				const party = { kind: "person" as const, person: peer.person };
				await place.setRole!({ party, role: "viewer" }, c);
				await until(ref.state, () => !ref.set, within("downgrade", p));
				await assert.rejects(set({ ...pin, active: false }, p));
				assert.equal((await ref.previews({}, p)).length, 1);
				await place.unsetRole!({ party }, c);
				await until(ref.state, (s) => s.kind === "ended" || s.kind === "failed", within("revoked", p));
				await assert.rejects(ref.previews({}, p));
				await assert.rejects(p.get(Pins, { workspace }));
			}, ctx);
			for (let root = 2; root <= pinLimit; root++) await pins.set({ root, active: true }, c);
			await assert.rejects(pins.set({ root: pinLimit + 1, active: true }, c));
			await pins.set(pin, c);
			await pins.set({ ...pin, active: false }, c);
			await pins.set({ ...pin, active: false }, c);
			await pins.set({ root: pinLimit + 1, active: true }, c);
			const result = await pins.previews({}, c);
			assert.equal(result.length, pinLimit);
			assert.ok(!result.some((r) => r.root === 1));
		}, ctx);
	},
);
