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

import { advanceRead } from "../unread-store.ts";

type Root = Ctx<PiRoamPrincipal>;
it("following, targeted notices and non-contiguous read progress stay personal", { timeout: 20000 }, async (t) => {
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
	const post = (root: number) => ({ root, reply: 0 });
	const follow = { root: 1, active: true };
	const mention = { person: peer.person, name: peer.name, start: 0 };
	await run(host, async (c) => {
		const writer = withTicks(await log(c), "write")!;
		await writer.send({ request: "one", text: "first" }, c);
		await writer.send({ request: "two", text: "@Ann", mentions: [mention] }, c);
		await writer.send({ request: "three", text: "last" }, c);
		await run(peer, async (p) => {
			const ref = await log(p);
			const reader = withTicks(ref, "read")!;
			await assert.rejects(reader.follow({ root: 4, active: true }, p));
			await reader.follow(follow, p);
			await reader.follow(follow, p);
			await assert.rejects(reader.seen({ items: [post(1), post(4)] }, p));
			await assert.rejects(reader.seen({ items: [{ root: 1, reply: 99 }] }, p));
			await reader.seen({ items: [post(3)] }, p);
			assert.deepEqual(await until(reader.cursor, (r) => r.length > 0, within("gap", p)), [{ through: 0 }]);
			assert.deepEqual(await until(reader.unread, (r) => r.length === 1, within("mention", p)), [
				{ ...post(2), mention: true },
			]);
			await reader.seen({ items: [post(1)] }, p);
			await until(reader.cursor, (r) => r[0]?.through === 1, within("first", p));
			const reply = { root: 1, request: "once", text: "@Ann", mentions: [mention] };
			await writer.reply(reply, c);
			await writer.reply(reply, c);
			await writer.reply({ root: 1, request: "also", text: "follow" }, c);
			await writer.reply({ root: 2, request: "other", text: "not followed" }, c);
			await assert.rejects(reader.seen({ items: [{ root: 2, reply: 1 }] }, p));
			const notices = await until(reader.unread, (r) => r.length === 3, within("followed", p));
			assert.deepEqual(notices.toReversed(), [
				{ root: 1, reply: 1, mention: true },
				{ root: 1, reply: 2, mention: false },
				{ ...post(2), mention: true },
			]);
			assert.deepEqual(await until(writer.unread, () => true, within("private", c)), []);
		});
	});
	server = await server.restart(context);
	await run(peer, async (p) => {
		const ref = await log(p);
		const reader = withTicks(ref, "write")!;
		await until(reader.unread, (r) => r.length === 3, within("restored", p));
		await reader.seen({ items: [post(2), { root: 1, reply: 1 }] }, p);
		await until(reader.cursor, (r) => r[0]?.through === 3, within("closed gap", p));
		await reader.reply({ root: 1, request: "me", text: "own" }, p);
		await run(host, async (c) => {
			const writer = withTicks(await log(c), "write")!;
			await writer.reply({ root: 1, request: "after", text: "still following" }, c);
			await until(reader.unread, (r) => r.length === 2 && r[0]?.reply === 5, within("persisted follow", p));
			await reader.follow({ ...follow, active: false }, p);
			await writer.reply({ root: 1, request: "unfollowed", text: "no longer following" }, c);
			await reader.seen(
				{
					items: [
						{ root: 1, reply: 2 },
						{ root: 1, reply: 5 },
					],
				},
				p,
			);
			await until(reader.unread, (r) => !r.length, within("caught up", p));
			await reader.follow(follow, p);
			await writer.reply({ root: 1, request: "before-loss", text: "pending" }, c);
			await until(reader.unread, (r) => r.length === 1, within("pending", p));
			await (await c.get(Workspace, { workspace })).unsetRole!(
				{ party: { kind: "person", person: peer.person } },
				c,
			);
		});
		await until(ref.state, (s) => s.kind === "ended" || s.kind === "failed", within("revoked", p));
		await assert.rejects(reader.follow(follow, p));
		await assert.rejects(reader.seen({ items: [post(1)] }, p));
	});
	await denied(peer);
	await run(host, async (c) => {
		const writer = withTicks(await log(c), "write")!;
		await writer.reply({ root: 1, request: "after-loss", text: "skip ex-member" }, c);
		await (await c.get(Workspace, { workspace })).setRole!(
			{ party: { kind: "person", person: peer.person }, role: "participant" },
			c,
		);
		await writer.reply({ root: 1, request: "after-regrant", text: "follow again first" }, c);
	});
	await run(peer, async (p) => {
		const reader = withTicks(await log(p), "read")!;
		assert.deepEqual(await until(reader.unread, () => true, within("no stale delivery", p)), []);
	});
});

it("closes a long contiguous read-ahead range without walking individual IDs", () => {
	const seen = advanceRead(
		0,
		[],
		Array.from({ length: 10000 }, (_, i) => i + 2),
	);
	assert.deepEqual(seen, { through: 0, ahead: [{ start: 2, end: 10001 }] });
	assert.deepEqual(advanceRead(seen.through, seen.ahead, [1, 1, 10005]), {
		through: 10001,
		ahead: [{ start: 10005, end: 10005 }],
	});
});
