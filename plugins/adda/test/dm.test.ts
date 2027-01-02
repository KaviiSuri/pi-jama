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
import { Direct, DM } from "../dm.ts";

import { Find, firstPage } from "../search.ts";

type Root = Ctx<PiRoamPrincipal>;
it("one private DM per pair across spaces, races, restart and revocation", { timeout: 20000 }, async (t) => {
	let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
	t.after(() => server.close(ctx));
	const admin = await owner(server, ctx);
	const run = async <T>(who: PagePerson, f: (c: Root) => Promise<T>) => (await server.client(who, ctx)).root(f, ctx);
	const space = (name: string) =>
		run(
			admin,
			async (c) =>
				(
					await (
						await c.get(Workspace, { workspace: PI_WORKSPACE })
					).makeWorkspace!({ kind: Space.name, name, input: {} }, c)
				).workspace,
		);
	const a = await space("Studio"),
		b = await space("Books");
	const member = (name: string) => person(server, { name, in: [a, b], role: "participant" }, ctx);
	const ann = await member("Ann"),
		bob = await member("Bob"),
		pat = await member("Pat");
	const other = await person(server, { name: "Not a member" }, ctx);
	const open = (me: PagePerson, peer: PagePerson, scope: WorkspaceId) =>
		run(me, async (c) => (await c.get(Direct, {})).open({ scope, peer: peer.person }, c));
	const [workspace, reverse] = await Promise.all([open(ann, bob, a), open(bob, ann, b)]);
	assert.equal(workspace, reverse);
	await assert.rejects(open(ann, ann, a));
	await assert.rejects(open(ann, other, b));
	await assert.rejects(open(ann, bob, workspace));
	const thing = await run(ann, async (c) => {
		const direct = await c.get(Direct, {});
		const rooms = await until(direct.rooms, (r) => r.length > 0, within("DM appeared", c));
		assert.deepEqual(rooms, [{ workspace, name: "Bob", peer: bob.person }]);
		const list = await c.get(ThingsList, { workspace, kind: NO_KIND, from: "here" });
		const { rows } = await until(list.list, (l) => l.rows.length > 0, within("fixed log", c));
		assert.equal(rows.length, 1);
		return idOf(Log, rows[0]!)!;
	});
	const find = (c: Root) => c.get(Find, { workspace });
	const term = { ...firstPage, text: "PRIVATE" };
	const log = (c: Root) => c.get(Log.contract, { workspace, thing });
	const target = { kind: "post", id: 1 } as const;
	const like = { ...target, emoji: "👍", active: true } as const;
	const query = { targets: [target] };
	const post = { request: "one", text: "private marker" },
		reply = { request: "two", root: 1, text: "private thread" };
	await run(ann, async (c) => {
		const held = withTicks(await log(c), "write")!;
		const forged = { request: "tag", text: "@Bob", mentions: [{ name: bob.name, person: bob.person, start: 0 }] };
		await assert.rejects(held.send(forged, c));
		await held.send(post, c);
		await assert.rejects(held.reply({ ...forged, root: 1 }, c));
		await held.reply(reply, c);
		await held.react(like, c);
	});
	await run(pat, async (c) => {
		await assert.rejects(log(c));
		await assert.rejects(find(c));
		assert.deepEqual(await until((await c.get(Direct, {})).rooms, () => true, within("no DM", c)), []);
	});
	server = await server.restart(ctx);
	assert.equal(await open(bob, ann, b), workspace);
	await run(admin, async (c) => {
		await assert.rejects(find(c));
		const places = await c.get(RolePlaces, {
			under: PI_WORKSPACE,
			kind: DM.name,
			containers: false,
			makes: "",
			activity: false,
		});
		const { rows } = await until(places.list, (l) => l.rows.length > 0, within("owner metadata", c));
		assert.deepEqual(
			rows.map((r) => r.name),
			["Direct message"],
		);
		assert.deepEqual(await until((await c.get(Direct, {})).rooms, () => true, within("no preview", c)), []);
		const held = withTicks(await log(c), "write")!;
		assert.deepEqual(await until(held.latest, () => true, within("no posts", c)), []);
		assert.deepEqual(await until(held.unread, () => true, within("no notices", c)), []);
		assert.deepEqual(await until(held.cursor, () => true, within("no cursor", c)), []);
		assert.deepEqual(await until(held.recent, () => true, within("no replies", c)), []);
		await assert.rejects(held.older({ before: 2 }, c));
		await assert.rejects(held.follow({ root: 1, active: true }, c));
		await assert.rejects(held.seen({ items: [{ root: 1, reply: 0 }] }, c));
		await assert.rejects(held.thread({ root: 1, before: 2 }, c));
		await assert.rejects(held.send(post, c));
		assert.deepEqual(await until(held.reactionChange, () => true, within("no changes", c)), []);
		await assert.rejects(held.reactions(query, c));
		await assert.rejects(held.react(like, c));
		const channel = (
			await (
				await c.get(Workspace, { workspace: a })
			).makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c)
		).workspace;
		await assert.rejects(c.get(Log.contract, { workspace: channel, thing }));
		await assert.rejects(held.reply(reply, c));
	});
	await run(bob, async (c) => {
		const direct = await c.get(Direct, {});
		await until(direct.rooms, (r) => r.length === 1, within("listed", c));
		const search = await find(c);
		assert.deepEqual((await search.search(term, c)).hits.map((h) => h.excerpt).sort(), [post.text, reply.text]);
		const ref = await log(c);
		const held = withTicks(ref, "write")!;
		await until(held.latest, (r) => r[0]?.text === post.text, within("restart history", c));
		await until(held.recent, (r) => r[0]?.text === reply.text, within("restart replies", c));
		assert.deepEqual(await held.reactions(query, c), [{ ...like, count: 1, active: false }]);
		await run(admin, async (h) =>
			(await h.get(Workspace, { workspace })).unsetRole!({ party: { kind: "person", person: bob.person } }, h),
		);
		await until(
			ref.state,
			(s) => s.kind === "ended" || (s.kind === "failed" && s.cause.kind === "denied"),
			within("revoked", c),
		);
		await until(direct.rooms, (r) => r.length === 0, within("no preview after revocation", c));
		await assert.rejects(held.older({ before: 2 }, c));
		await assert.rejects(held.follow({ root: 1, active: true }, c));
		await assert.rejects(held.seen({ items: [{ root: 1, reply: 0 }] }, c));
		await assert.rejects(held.reply(reply, c));
		await assert.rejects(search.search(term, c));
		await assert.rejects(find(c));
	});
	await assert.rejects(open(ann, bob, a));
	await assert.rejects(open(bob, ann, b));
	await run(bob, async (c) => assert.rejects(log(c)));
	server = await server.restart(ctx);
	await assert.rejects(open(bob, ann, a));
	await run(bob, async (c) => assert.rejects(log(c)));
	const withOwner = await open(admin, ann, a);
	assert.notEqual(withOwner, workspace);
	assert.equal(await open(ann, admin, b), withOwner);
});
