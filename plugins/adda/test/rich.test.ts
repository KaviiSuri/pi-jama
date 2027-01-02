import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as ctx,
	type KindName,
	Locate,
	NOT_ASKED,
	PI_WORKSPACE,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type Post, type Reply, Space } from "../contract.ts";
import { boardView, documentLinks, preview, widgetView } from "../document-link.ts";
import { currentSelection, type Selection } from "../voice-check.ts";

it("rechecks the exact post or reply before releasing any text to Voice", async () => {
	const post = { id: 1, text: "Private text" } as Post;
	const reply = { ...post, id: 3, root: 1, position: 2 } as Reply;
	const reader = { older: async () => [post], thread: async () => [reply] };
	for (const selected of [post, reply]) {
		assert.ok(await currentSelection(reader, selected, ctx));
		for (const stale of [
			{ ...selected, id: 2 },
			{ ...selected, text: "Old text" },
			{ ...selected, deleted: true },
			{ ...selected, revision: 1 },
		])
			assert.equal(await currentSelection(reader, stale, ctx), false);
	}
	assert.equal(await currentSelection(reader, { ...reply, root: 2 }, ctx), false);
	const deleted: Selection = { ...post, deleted: true };
	assert.equal(await currentSelection({ ...reader, older: async () => [deleted as Post] }, post, ctx), false);
	assert.equal(await currentSelection({ ...reader, thread: async () => [] }, reply, ctx), false);
	await assert.rejects(
		currentSelection(
			{
				...reader,
				older: async () => {
					throw new Error("revoked");
				},
			},
			post,
			ctx,
		),
	);
});
const plugins = [join(import.meta.dirname, "..")];
it("board and widget previews use live read access, never a pasted view choice", { timeout: 18000 }, async (t) => {
	const server = await testServer({ plugins }, ctx);
	t.after(() => server.close(ctx));
	const admin = await owner(server, ctx);
	const peer = await person(server, { name: "Ann" }, ctx);
	await (await server.client(admin, ctx)).root(async (c) => {
		const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
		const { workspace } = await pi.makeWorkspace!({ kind: Space.name, name: "Studio", input: {} }, c);
		const place = await c.get(Workspace, { workspace });
		const party = { kind: "person" as const, person: peer.person };
		for (const view of [boardView, widgetView]) {
			const name = view === boardView ? "Sketch" : "Calculator";
			const input = view === boardView ? {} : { html: "<button>Local</button>" };
			const { thing } = await place.makeThing!({ kind: String(view) as KindName, name, input }, c);
			const url = `/at/w/${workspace}/t/${thing}?view=${view === boardView ? widgetView : boardView}`;
			const [target] = documentLinks(url, "https://pi.example", null).values();
			assert.ok(target);
			const args = { ...NOT_ASKED, workspace, thing };
			await (await server.client(peer, ctx)).root(async (p) => {
				await assert.rejects(p.get(Locate, args));
				await place.setRole!({ party, role: "viewer" }, c);
				const ref = await p.get(Locate, args);
				const location = await until(ref.located, (r) => r.kind === "ready", within("reader", p));
				assert.ok(location.kind === "ready" && location.placement === "here");
				assert.deepEqual(preview(location.row, target), { name, view });
				assert.equal(preview({ ...location.row, hidden: true }, target), undefined);
				assert.equal(preview({ ...location.row, ticks: [] }, target), undefined);
				await place.unsetRole!({ party }, c);
				await until(ref.state, (r) => r.kind === "failed" || r.kind === "ended", within("revoked", p));
				await assert.rejects(p.get(Locate, args));
			}, ctx);
		}
	}, ctx);
});
