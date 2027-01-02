import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, PI_WORKSPACE, until, Workspace } from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel } from "../contract.ts";
import { Direct } from "../dm.ts";
import { Typing, Typists } from "../typing.ts";

it(
	"typing is writer-only, scoped per channel and thread, and ends on release, disconnect or role loss",
	{ timeout: 20000 },
	async (t) => {
		const server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
		t.after(() => server.close(ctx));
		const admin = await owner(server, ctx);
		const host = await server.client(admin, ctx);
		await host.root(async (c) => {
			const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
			const create = async (name: string) =>
				(await pi.makeWorkspace!({ kind: Channel.name, name, input: {} }, c)).workspace;
			const workspace = await create("general");
			const other = await create("outside");
			const room = { workspace, root: 0 };
			const thread = { workspace, root: 1 };
			const peer = await person(server, { name: "Ann", in: [workspace], role: "participant" }, ctx);
			const viewer = await person(server, { name: "Pat", in: [workspace], role: "viewer" }, ctx);
			const dm = await (await c.get(Direct, {})).open({ scope: workspace, peer: peer.person }, c);
			for (const kind of [Typing, Typists] as const) {
				await assert.rejects(c.get(kind, { workspace: dm, root: 0 }));
				await assert.rejects(c.get(kind, { workspace: PI_WORKSPACE, root: 0 }));
			}
			const channel = await c.get(Typists, room);
			const replies = await c.get(Typists, thread);
			const different = await c.get(Typists, { workspace, root: 2 });
			const elsewhere = await c.get(Typists, { workspace: other, root: 0 });
			const writerRow = { name: peer.name, person: peer.person };
			const expect = async (ref: typeof channel, writing: boolean) =>
				assert.deepEqual(
					await until(ref.people, (rows) => rows.length === Number(writing), within("typing roster", c)),
					writing ? [writerRow] : [],
				);
			const watcher = await server.client(viewer, ctx);
			await watcher.root(async (v) => {
				await assert.rejects(v.get(Typing, room));
				await assert.rejects(v.get(Typists, { workspace: other, root: 0 }));
				const read = await v.get(Typists, room);
				const writer = await server.client(peer, ctx);
				await writer.root(async (p) => {
					await p.get(Typing, room);
					await expect(read, true);
					await expect(channel, true);
					await expect(await p.get(Typists, room), false);
					await expect(replies, false);
					await expect(elsewhere, false);
					const duplicate = await server.client(peer, ctx);
					await duplicate.root(async (d) => {
						await d.get(Typing, room);
						await expect(channel, true);
					}, ctx);
					await expect(channel, true);
				}, ctx);
				await expect(channel, false);
				await expect(read, false);
				await assert.rejects(
					writer.root(async (p) => {
						await p.get(Typing, thread);
						await expect(replies, true);
						await expect(different, false);
						await expect(channel, false);
						await writer.close(ctx);
					}, ctx),
					{ code: "released", reason: "closed" },
				);
				await expect(replies, false);
				const reconnected = await server.client(peer, ctx);
				await reconnected.root(async (p) => {
					await expect(channel, false);
					const signal = await p.get(Typing, room);
					await expect(read, true);
					const place = await c.get(Workspace, { workspace });
					await place.unsetRole!({ party: { kind: "person", person: viewer.person } }, c);
					await until(read.state, (r) => r.kind === "failed" || r.kind === "ended", within("reader revoked", v));
					await assert.rejects(v.get(Typists, room));
					await place.setRole!({ party: { kind: "person", person: peer.person }, role: "viewer" }, c);
					await until(
						signal.state,
						(r) => r.kind === "failed" || r.kind === "ended",
						within("writer downgraded", p),
					);
					await expect(channel, false);
					await assert.rejects(p.get(Typing, room));
				}, ctx);
			}, ctx);
		}, ctx);
	},
);
