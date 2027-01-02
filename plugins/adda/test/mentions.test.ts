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
import { Channel, Log } from "../contract.ts";

type Root = Ctx<PiRoamPrincipal>;
it("mentions name current readers without granting access", { timeout: 20000 }, async (t) => {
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
	const mention = { person: peer.person, name: peer.name, start: 3 };
	const message = { request: "hello", text: "👋 @Ann", mentions: [mention] };
	await run(host, async (c) => {
		const held = withTicks(await log(c), "write")!;
		assert.equal(await held.send(message, c), 1);
		assert.equal(await held.send(message, c), 1);
		await assert.rejects(held.send({ ...message, mentions: [] }, c));
		await assert.rejects(held.send({ ...message, request: "bad", mentions: [{ ...mention, start: 2 }] }, c));
		await assert.rejects(held.send({ ...message, request: "bad", mentions: [mention, mention] }, c));
		await assert.rejects(
			held.send({ ...message, request: "bad", text: "👋 @Pat", mentions: [{ ...mention, name: "Pat" }] }, c),
		);
		await assert.rejects(
			held.send(
				{
					...message,
					request: "outsider",
					text: "👋 @Pat",
					mentions: [{ ...mention, person: outsider.person, name: outsider.name }],
				},
				c,
			),
		);
		assert.equal(await held.reply({ ...message, root: 1 }, c), 1);
		assert.equal(await held.send({ request: "plain", text: "@Ann" }, c), 2);
	});
	await denied(outsider);
	const check = async (c: Root) => {
		const held = withTicks(await log(c), "read")!;
		const posts = await until(held.latest, (r) => r.length === 2, within("live posts", c));
		assert.deepEqual(posts[0]?.mentions, [mention]);
		assert.equal(posts[1]?.mentions, undefined);
		const replies = await until(held.recent, (r) => r.length === 1, within("live replies", c));
		assert.deepEqual(replies[0]?.mentions, [mention]);
		assert.deepEqual((await held.older({ before: 2 }, c))[0]?.mentions, [mention]);
		assert.deepEqual((await held.thread({ root: 1, before: 2 }, c))[0]?.mentions, [mention]);
	};
	await run(peer, check);
	server = await server.restart(context);
	await run(peer, check);
	await run(host, async (c) => {
		await (await c.get(Workspace, { workspace })).unsetRole!({ party: { kind: "person", person: peer.person } }, c);
		await assert.rejects(withTicks(await log(c), "write")!.send({ ...message, request: "stale" }, c));
	});
	await denied(peer);
});
