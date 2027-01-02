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
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log, Space } from "../contract.ts";
import { Direct } from "../dm.ts";
import { ExternalReplies } from "../external.ts";
import { Groups } from "../group.ts";
import { Pins } from "../pins.ts";
import { Find, firstPage } from "../search.ts";
import { Typing } from "../typing.ts";

type Root = Ctx<PiRoamPrincipal>;
it("one private group per exact set, isolated from pairs and never re-granted", { timeout: 20000 }, async (t) => {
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
	const choose = (me: PagePerson, peers: PagePerson[], scope = a) =>
		run(me, async (c) => (await c.get(Groups, {})).open({ scope, peers: peers.map((p) => p.person) }, c));
	const pair = await run(ann, async (c) => (await c.get(Direct, {})).open({ scope: a, peer: bob.person }, c));
	const locate = async (c: Root, workspace: WorkspaceId) => {
		const list = await c.get(ThingsList, { workspace, kind: NO_KIND, from: "here" });
		const row = (await until(list.list, (l) => l.rows.length === 1, within("one log", c))).rows[0]!;
		return idOf(Log, row)!;
	};
	await run(ann, async (c) => {
		const pairLog = await c.get(Log.contract, { workspace: pair, thing: await locate(c, pair) });
		const pairWriter = withTicks(pairLog, "write")!;
		await pairWriter.send({ text: "Private", request: "first" }, c);
		await pairWriter.edit({ kind: "post", id: 1, revision: 0, text: "PAIR ONLY" }, c);
	});
	const [workspace, reverse, third] = await Promise.all([
		choose(ann, [bob, pat]),
		choose(pat, [bob, ann], b),
		choose(bob, [ann, pat]),
	]);
	assert.equal(workspace, reverse);
	assert.equal(workspace, third);
	assert.notEqual(pair, workspace);
	await assert.rejects(choose(ann, [bob, bob]));
	await assert.rejects(choose(ann, [ann, bob]));
	await assert.rejects(choose(ann, [bob, other]));
	await assert.rejects(choose(bob, [ann, pat], pair));
	const more = await member("Kay");
	const different = await choose(ann, [bob, more]);
	assert.notEqual(different, workspace);
	const thing = await run(ann, (c) => locate(c, workspace));
	const log = (c: Root) => c.get(Log.contract, { workspace, thing });
	const text = "GROUP ONLY";
	const post = { request: "first", text };
	await run(ann, async (c) => {
		const held = withTicks(await log(c), "write")!;
		assert.deepEqual(await held.older({ before: 9 }, c), []);
		await held.send({ ...post, text: "Private" }, c);
		await held.edit({ kind: "post", id: 1, revision: 0, text }, c);
		await held.reply({ root: 1, text: "Group reply", request: "reply" }, c);
		await assert.rejects(c.get(Typing, { workspace, root: 0 }));
		await assert.rejects(c.get(Pins, { workspace }));
	});
	// A stray native role is never membership of the immutable group.
	await run(admin, async (c) =>
		(await c.get(Workspace, { workspace })).setRole!(
			{ party: { kind: "person", person: more.person }, role: "participant" },
			c,
		),
	);
	await run(more, async (c) => {
		const rows = await until((await c.get(Groups, {})).rooms, (r) => !!r.length, within("only own group", c));
		assert.deepEqual(
			rows.map((r) => r.workspace),
			[different],
		);
		const held = withTicks(await log(c), "write")!;
		assert.deepEqual(await until(held.latest, () => true, c), []);
		await assert.rejects(held.thread({ root: 1, before: 9 }, c));
		await assert.rejects(held.send(post, c));
		await assert.rejects(held.edit({ kind: "post", id: 1, revision: 1 }, c));
		await assert.rejects(held.patches({ targets: [{ kind: "post", id: 1 }] }, c));
		await assert.rejects(c.get(Find, { workspace }));
		const own = withTicks(
			await c.get(Log.contract, { workspace: different, thing: await locate(c, different) }),
			"read",
		)!;
		assert.deepEqual(await own.older({ before: 9 }, c), []);
	});
	const channel = await run(
		admin,
		async (c) =>
			(
				await (
					await c.get(Workspace, { workspace: a })
				).makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c)
			).workspace,
	);
	await run(admin, async (c) => {
		const held = withTicks(await log(c), "write")!;
		assert.deepEqual(await until(held.latest, () => true, c), []);
		assert.deepEqual(await until(held.recent, () => true, c), []);
		await assert.rejects(held.older({ before: 10 }, c));
		await assert.rejects(held.send(post, c));
		await assert.rejects(held.thread({ root: 1, before: 9 }, c));
		await assert.rejects(c.get(Find, { workspace }));
		assert.deepEqual(await until((await c.get(Groups, {})).rooms, () => true, c), []);
	});
	await server.host.root(async (c) => {
		const bridge = await c.get(ExternalReplies, {});
		const forged = {
			workspace,
			thing,
			person: ann.person,
			bot: a,
			root: 1,
			name: "Bot",
			text: "forged",
			request: "fake",
		};
		await assert.rejects(bridge.publish(forged, c));
		await assert.rejects(bridge.publish({ ...forged, workspace: channel }, c));
		await assert.rejects(
			bridge.publish({ ...forged, selection: { peer: bob.person, items: [{ reply: 0, text }] } }, c),
		);
	}, ctx);
	server = await server.restart(ctx);
	assert.equal(await choose(bob, [pat, ann], b), workspace);
	await run(pat, async (c) => {
		const groups = await c.get(Groups, {});
		const rows = await until(groups.rooms, (r) => r.length === 1, within("listed", c));
		assert.equal(rows[0]!.workspace, workspace);
		const search = await c.get(Find, { workspace });
		const term = { ...firstPage, text: "GROUP ONLY" };
		assert.equal((await search.search(term, c)).hits.length, 1);
		const ref = await log(c);
		const held = withTicks(ref, "write")!;
		assert.deepEqual(
			(await held.older({ before: 9 }, c)).map((r) => r.text),
			[text],
		);
		await run(admin, async (h) =>
			(await h.get(Workspace, { workspace })).unsetRole!({ party: { kind: "person", person: pat.person } }, h),
		);
		await until(ref.state, (s) => s.kind === "ended" || s.kind === "failed", within("role lost", c));
		await until(groups.rooms, (r) => r.length === 0, within("list cleared", c));
		await assert.rejects(held.send(post, c));
		await assert.rejects(search.search(term, c));
	});
	await assert.rejects(choose(ann, [pat, bob]));
	await assert.rejects(choose(pat, [bob, ann]));
	server = await server.restart(ctx);
	await assert.rejects(choose(bob, [ann, pat]));
	await run(pat, async (c) => assert.rejects(log(c)));
	await run(bob, async (c) => {
		const held = withTicks(await log(c), "read")!;
		assert.deepEqual(
			(await held.thread({ root: 1, before: 9 }, c)).map((r) => r.text),
			["Group reply"],
		);
		const original = await c.get(Log.contract, { workspace: pair, thing: await locate(c, pair) });
		assert.deepEqual(
			(await withTicks(original, "read")!.older({ before: 9 }, c)).map((r) => r.text),
			["PAIR ONLY"],
		);
	});
});
