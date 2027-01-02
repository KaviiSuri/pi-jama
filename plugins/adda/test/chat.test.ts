import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	NO_KIND,
	type PiRoamPrincipal,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log, pageSize } from "../contract.ts";

type Root = Ctx<PiRoamPrincipal>;
it("two people share one channel, not a session", { timeout: 20000 }, async (t) => {
	let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, context);
	t.after(() => server.close(context));
	const host = await owner(server, context);
	const run = async <T>(who: PagePerson, fn: (ctx: Root) => Promise<T>) =>
		(await server.client(who, context)).root(fn, context);
	const pi = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), context);
	const workspace = await run(
		host,
		async (c) =>
			(
				await (
					await c.get(Workspace, { workspace: pi })
				).makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c)
			).workspace,
	);
	const peer = await person(server, { name: "Ann", in: [workspace], role: "participant" }, context);
	const outsider = await person(server, { name: "Pat" }, context);
	const thing = await run(host, async (c) => {
		const list = await c.get(ThingsList, { workspace, kind: NO_KIND, from: "here" });
		const { rows } = await until(list.list, (l) => l.rows.length > 0, within("messages", c));
		assert.deepEqual(
			rows.map((r) => r.kind),
			[Log.name],
		);
		assert.equal(rows[0]!.fixed, true);
		return idOf(Log, rows[0]!)!;
	});
	const log = async (c: Root) => c.get(Log.contract, { workspace, thing });
	const denied = async (who: PagePerson) =>
		run(who, async (c) => {
			await assert.rejects(log(c));
		});
	await denied(outsider);
	const first = { request: "same", text: "hello" };
	const second = { request: "same", text: "hi" };
	const check = async (c: Root) => {
		const held = withTicks(await log(c), "read")!;
		const rows = await until(held.latest, (rows) => rows.length >= 2, within("both posts", c));
		assert.deepEqual(
			rows.map((r) => [r.id, r.person, r.name, r.text]),
			[
				[1, host.person, host.name, first.text],
				[2, peer.person, peer.name, second.text],
			],
		);
	};
	await run(host, async (c) => {
		const held = withTicks(await log(c), "write")!;
		assert.equal(await held.send(first, c), 1);
		await run(peer, async (p) => {
			const other = withTicks(await log(p), "write")!;
			assert.deepEqual(await Promise.all([other.send(second, p), other.send(second, p)]), [2, 2]);
		});
		await check(c);
	});
	await run(peer, check);
	const viewer = await person(server, { name: "Lee", in: [workspace], role: "viewer" }, context);
	await run(viewer, async (c) => {
		assert.equal((await log(c)).send, undefined);
		await check(c);
	});
	server = await server.restart(context);
	await run(host, check);
	await run(peer, async (c) => {
		const ref = await log(c);
		const held = withTicks(ref, "write")!;
		assert.equal(await held.send(second, c), 2);
		await assert.rejects(held.send({ ...second, text: "changed" }, c));
		await run(host, async (h) => {
			const place = await h.get(Workspace, { workspace });
			await place.unsetRole!({ party: { kind: "person", person: peer.person } }, h);
		});
		await until(
			ref.state,
			(s) => s.kind === "ended" || (s.kind === "failed" && s.cause.kind === "denied"),
			within("revocation", c),
		);
		await assert.rejects(held.send({ request: "new", text: "denied" }, c));
		await assert.rejects(held.older({ before: 3 }, c));
	});
	await denied(peer);
	await run(host, async (c) => {
		const held = withTicks(await log(c), "write")!;
		await run(viewer, async (v) => {
			const reader = withTicks(await log(v), "read")!;
			for (let i = 0; i < pageSize; i++)
				assert.equal(await held.send({ request: String(i), text: String(i) }, c), i + 3);
			const latest = await until(reader.latest, (p) => p.at(-1)?.id === pageSize + 2, within("tail", v));
			assert.equal(latest.length, pageSize);
			assert.deepEqual(
				(await reader.older({ before: latest[0]!.id }, v)).map((r) => r.id),
				[1, 2],
			);
		});
	});
});
