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
import { ExternalReplies } from "../external.ts";
import { messageRoute, seek } from "../message-route.ts";
import { Find, firstPage } from "../search.ts";

type Root = Ctx<PiRoamPrincipal>;
it("search pages and linked windows respect channel access and bot authorship", { timeout: 20000 }, async (t) => {
	const server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, context);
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
	const find = (c: Root) => c.get(Find, { workspace });
	await run(outsider, async (c) => assert.rejects(find(c)));
	await run(host, async (c) => {
		const writer = withTicks(await log(c), "write")!;
		await writer.send({ text: "Expedition plans", request: "original" }, c);
		await server.host.root(
			async (h) =>
				(await h.get(ExternalReplies, {})).publish(
					{
						workspace,
						thing,
						root: 1,
						bot: workspace,
						person: peer.person,
						name: "Compass",
						request: "agent",
						text: "Expedition forecast",
					},
					h,
				),
			context,
		);
		for (let i = 0; i < pageSize + 1; i++) {
			await writer.send({ text: `Note ${i}`, request: `p${i}` }, c);
			await writer.reply({ root: 1, text: `Answer ${i}`, request: `r${i}` }, c);
		}
	});
	await run(peer, async (c) => {
		const search = await find(c);
		const args = { ...firstPage, text: "expedition" };
		const page = await search.search(args, c);
		assert.equal(page.hits.length, 2);
		const bot = page.hits.find((h) => h.reply)!;
		assert.deepEqual(bot, {
			root: 1,
			reply: 1,
			name: "Compass",
			bot: true,
			excerpt: "Expedition forecast",
			at: bot.at,
		});
		const reader = withTicks(await log(c), "read")!;
		const linked = await seek(reader, bot, c);
		assert.equal(linked?.post.text, "Expedition plans");
		assert.equal(linked?.replies.at(-1)?.text, bot.excerpt);
		assert.equal(await seek(reader, { root: 2, reply: 1 }, c), null);
		const first = await search.search({ ...firstPage, text: "note" }, c);
		assert.equal(first.hits.length, 25);
		assert.ok(first.posts);
		const next = await search.search({ posts: first.posts, replies: null, text: "note" }, c);
		assert.equal(next.hits[0]?.root, first.hits.at(-1)!.root - 1);
		await run(host, async (h) =>
			(await h.get(Workspace, { workspace })).unsetRole!({ party: { kind: "person", person: peer.person } }, h),
		);
		await until(search.state, (s) => s.kind === "ended" || s.kind === "failed", within("search revoked", c));
		await assert.rejects(search.search(args, c));
		await assert.rejects(find(c));
	});
});
it("links carry only positive safe message IDs", () => {
	for (const address of [
		{ root: 2, reply: 0 },
		{ root: 2, reply: 55 },
	])
		assert.deepEqual(messageRoute.parse(messageRoute.format(address))?.value, address);
	for (const bad of [
		["message"],
		["message", "0"],
		["message", "1", "-2"],
		["message", "01"],
		["message", "1", "2", "3"],
		["message", "9007199254740992"],
	])
		assert.equal(messageRoute.parse(bad), undefined);
});
