import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as ctx,
	idOf,
	Locate,
	NO_KIND,
	NOT_ASKED,
	PI_WORKSPACE,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind, DocumentView } from "@earendil-works/pi-roam/v1/markdown-documents";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log, Space } from "../contract.ts";
import { documentLinks, documentView, preview } from "../document-link.ts";

const plugins = [fileURLToPath(new URL("../", import.meta.url))];
const origin = "https://pi.example";
it("accepts only local thing routes, not external, invite or arbitrary view links", () => {
	const base = "https://shell.example/pi/abc";
	const parse = (s: string) => [...documentLinks(s, origin, base).values()];
	assert.equal(documentView, DocumentView);
	assert.equal(parse("/w/place/t/one /w/place/t/two /w/place/t/three /w/place/t/four").length, 3);
	const target = { kind: "thing", workspace: "place", thing: "doc" };
	for (const url of [
		`${origin}/at/w/place/t/doc?from=pi.coding.app`,
		`${base}/w/pi/place/t/doc?view=${DocumentView}`,
		"/w/pi/place/-/~thing/doc?app=pi.coding.app",
		"/at/w/place/t/doc",
	])
		assert.deepEqual(parse(`Read ${url}. ${url}`), [target]);
	for (const url of [
		"https://evil.example/w/place/t/doc",
		"https://pi.example@evil.example/w/place/t/doc",
		"https://evil.example@pi.example/w/place/t/doc",
		"https://shell.example/pi/abcd/w/place/t/doc",
		"//evil.example/w/place/t/doc",
		"javascript:/w/place/t/doc",
		"/w/place/t/doc?view=evil.view",
		"/w/place/t/doc?invite=abc",
		"/w/place/t/doc/settings",
		"/w/place/t/doc%2fother",
		"/w/place/t/doc#invite",
		"/w/place/-/~side/doc",
		"/at/w/a/b/t/doc",
	])
		assert.deepEqual(parse(url), [], url);
});
it(
	"a shared link is still only text; the viewer needs independent, live document access",
	{ timeout: 20000 },
	async (t) => {
		let server = await testServer({ plugins }, ctx);
		t.after(() => server.close(ctx));
		const admin = await owner(server, ctx);
		const title = "Trail notes";
		const markdown = "Camp at the north ridge";
		const { workspace, thing, channel, log } = await (await server.client(admin, ctx)).root(async (c) => {
			const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
			const { workspace } = await pi.makeWorkspace!({ kind: Space.name, name: "Editorial", input: {} }, c);
			const { thing } = await (await c.get(Workspace, { workspace })).makeThing!(
				{ kind: DocumentKind.name, name: title, input: { markdown } },
				c,
			);
			const { workspace: channel } = await pi.makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c);
			const list = await c.get(ThingsList, { workspace: channel, kind: NO_KIND, from: "here" });
			const log = idOf(Log, (await until(list.list, (r) => r.rows.length > 0, within("log", c))).rows[0]!)!;
			const writer = withTicks(await c.get(Log.contract, { workspace: channel, thing: log }), "write")!;
			await writer.send({ request: "link", text: `Read /at/w/${workspace}/t/${thing}` }, c);
			return { workspace, thing, channel, log };
		}, ctx);
		const peer = await person(server, { name: "Ann", in: [channel], role: "participant" }, ctx);
		const party = { kind: "person" as const, person: peer.person };
		const change = async (grant: boolean) =>
			(await server.client(admin, ctx)).root(async (c) => {
				const place = await c.get(Workspace, { workspace });
				if (grant) await place.setRole!({ party, role: "viewer" }, c);
				else await place.unsetRole!({ party }, c);
			}, ctx);
		const params = { workspace, thing };
		const target = { kind: "thing" as const, ...params };
		await (await server.client(peer, ctx)).root(async (c) => {
			const logRef = withTicks(await c.get(Log.contract, { workspace: channel, thing: log }), "read")!;
			const [post] = await until(logRef.latest, (r) => r.length > 0, within("link received", c));
			assert.deepEqual([...documentLinks(post!.text, origin, null).values()], [target]);
			assert.ok(!JSON.stringify(post).includes(title) && !JSON.stringify(post).includes(markdown));
			await assert.rejects(c.get(DocumentKind.contract, params));
			await assert.rejects(c.get(Locate, { ...NOT_ASKED, ...params }));
			await change(true);
			const location = await c.get(Locate, { ...NOT_ASKED, ...params });
			const answer = await until(location.located, (r) => r.kind === "ready", within("grant", c));
			assert.ok(answer.kind === "ready" && answer.placement === "here");
			assert.equal(preview(answer.row, target)?.name, title);
			for (const row of [
				{ ...answer.row, kind: Log.name },
				{ ...answer.row, available: false },
				{ ...answer.row, letIn: false },
				{ ...answer.row, ticks: [] },
			])
				assert.equal(preview(row, target), undefined);
			const doc = withTicks(await c.get(DocumentKind.contract, params), "read")!;
			assert.deepEqual(await doc.readText({}, c), { markdown });
			await change(false);
			await until(location.state, (r) => r.kind === "failed" || r.kind === "ended", within("revoked", c));
			await assert.rejects(doc.readText({}, c));
		}, ctx);
		server = await server.restart(ctx);
		await (await server.client(peer, ctx)).root(async (c) => {
			await assert.rejects(c.get(DocumentKind.contract, params));
		}, ctx);
	},
);
it("Adda loads without native content plugins", { timeout: 15000 }, async (t) => {
	const server = await testServer({ plugins, leaveOut: ["markdown-documents", "html-widgets", "canvas"] }, ctx);
	t.after(() => server.close(ctx));
	const admin = await owner(server, ctx);
	await (await server.client(admin, ctx)).root(async (c) => {
		await (await c.get(Workspace, { workspace: PI_WORKSPACE })).makeWorkspace!(
			{ kind: Channel.name, name: "general", input: {} },
			c,
		);
	}, ctx);
});
