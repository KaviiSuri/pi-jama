import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as ctx,
	idOf,
	PI_WORKSPACE,
	RequestInbox,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../../adda/contract.ts";
import { Direct } from "../../adda/dm.ts";
import { reason, threads } from "../threads.ts";

it("Later covers only the deferred thread and updates through its last notice", () => {
	const pending = [
		{ root: 1, reply: 0, mention: true },
		{ root: 2, reply: 1, mention: false },
	];
	const later = [{ root: 1, reply: 0 }];
	assert.equal(threads(pending, later).deferred[0]?.root, 1);
	assert.equal(threads(pending, later).active[0]?.root, 2);
	assert.equal(threads(pending, []).active.length, 2);
	const replies = Array.from({ length: 49 }, (_, i) => ({ root: 1, reply: i + 2, mention: false }));
	const window = threads([...pending, ...replies], later);
	assert.equal(window.deferred.length, 0);
	assert.equal(window.partial, true);
	assert.equal(window.active.length, 2);
	assert.equal(window.active[0]?.first, 0);
	assert.equal(threads(replies, later).partial, false);
});
const plugins = ["adda", "inbox", "adda-inbox"].map((name) => join(import.meta.dirname, "../..", name));
it("groups pending notices without creating requests and respects live room access", { timeout: 20000 }, async (t) => {
	let server = await testServer({ plugins }, ctx);
	t.after(() => server.close(ctx));
	const admin = await owner(server, ctx);
	const { workspace, thing } = await (await server.client(admin, ctx)).root(async (c) => {
		const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
		const { workspace } = await pi.makeWorkspace!({ kind: Channel.name, name: "meetups", input: {} }, c);
		const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
		const thing = idOf(Log, (await until(list.list, (l) => l.rows.length > 0, within("messages", c))).rows[0]!)!;
		return { workspace, thing };
	}, ctx);
	const peer = await person(server, { name: "Ann", in: [workspace], role: "participant" }, ctx);
	const mention = { start: 0, name: peer.name, person: peer.person };
	await (await server.client(admin, ctx)).root(async (c) => {
		const writer = withTicks(await c.get(Log.contract, { workspace, thing }), "write")!;
		await writer.send({ request: "one", text: "Saturday meetup" }, c);
		await (await server.client(peer, ctx)).root(async (p) => {
			const reader = withTicks(await p.get(Log.contract, { workspace, thing }), "read")!;
			await reader.follow({ root: 1, active: true }, p);
		}, ctx);
		await writer.reply({ root: 1, request: "a", text: "Doors open at ten" }, c);
		await writer.reply({ root: 1, request: "b", text: "@Ann can you bring a camera?", mentions: [mention] }, c);
		await writer.send({ request: "two", text: "@Ann see you tomorrow!", mentions: [mention] }, c);
	}, ctx);
	server = await server.restart(ctx);
	await (await server.client(peer, ctx)).root(async (p) => {
		const ref = await p.get(Log.contract, { workspace, thing });
		const reader = withTicks(ref, "read")!;
		const notices = await until(reader.unread, (items) => items.length === 3, within("notices", p));
		const { rows, partial } = threads(notices);
		assert.equal(partial, false);
		assert.equal(rows.length, 2);
		const first = rows.find((r) => r.root === 1)!;
		assert.deepEqual(first, { root: 1, first: 1, last: 2, mentions: 1, replies: 1 });
		assert.equal(reason(first), "Mentioned you · Reply to a thread you follow");
		assert.deepEqual((await (await p.get(RequestInbox, {})).actionablePage({ limit: 10 }, p)).rows, []);
		await reader.seen({ items: [{ root: 1, reply: first.first }] }, p);
		const left = threads(await until(reader.unread, (r) => r.length === 2, within("read", p)));
		assert.equal(left.rows.find((r) => r.root === 1)?.first, 2);
		const second = await person(server, { name: "Bo", in: [workspace], role: "participant" }, ctx);
		const dm = await (await p.get(Direct, {})).open({ scope: workspace, peer: second.person }, p);
		const list = await p.get(ThingsList, { workspace: dm, kind: Log.name, from: "here" });
		const id = idOf(Log, (await until(list.list, (l) => l.rows.length > 0, within("dm messages", p))).rows[0]!)!;
		const pair = withTicks(await p.get(Log.contract, { workspace: dm, thing: id }), "write")!;
		await pair.send({ request: "dm", text: "Private" }, p);
		await pair.follow({ root: 1, active: true }, p);
		await (await server.client(second, ctx)).root(async (c) => {
			const writer = withTicks(await c.get(Log.contract, { workspace: dm, thing: id }), "write")!;
			await writer.reply({ root: 1, request: "answer", text: "Got it" }, c);
		}, ctx);
		assert.equal(
			threads(await until(pair.unread, (r) => r.length === 1, within("pair reply", p))).rows[0]?.replies,
			1,
		);
		await (await server.client(admin, ctx)).root(async (c) => {
			const rooms = await until((await c.get(Direct, {})).rooms, () => true, within("pair", c));
			assert.ok(!rooms.some((r) => r.workspace === dm));
			const outsider = await c.get(Log.contract, { workspace: dm, thing: id });
			const read = withTicks(outsider, "read");
			if (read) assert.deepEqual(await until(read.unread, () => true, within("private", c)), []);
			await (await c.get(Workspace, { workspace })).unsetRole!(
				{ party: { kind: "person", person: peer.person } },
				c,
			);
		}, ctx);
		await until(ref.state, (s) => s.kind === "ended" || s.kind === "failed", within("revoked", p));
		await assert.rejects(p.get(Log.contract, { workspace, thing }));
	}, ctx);
});
