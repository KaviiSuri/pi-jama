import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, PI_WORKSPACE, until, Workspace } from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Space } from "../contract.ts";
import { Direct } from "../dm.ts";
import { ChannelPresence } from "../presence.ts";

it(
	"only connected readers in this channel appear, once per person, until disconnect or revocation",
	{ timeout: 20000 },
	async (t) => {
		const server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
		t.after(() => server.close(ctx));
		const admin = await owner(server, ctx);
		const observer = await server.client(admin, ctx);
		await observer.root(async (c) => {
			const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
			const space = (await pi.makeWorkspace!({ kind: Space.name, name: "Studio", input: {} }, c)).workspace;
			const studio = await c.get(Workspace, { workspace: space });
			const create = async (name: string) =>
				(await studio.makeWorkspace!({ kind: Channel.name, name, input: {} }, c)).workspace;
			const workspace = await create("general");
			const other = await create("outside");
			const peer = await person(server, { name: "Ann", in: [space], role: "participant" }, ctx);
			const stranger = await person(server, { name: "Pat", in: [other], role: "viewer" }, ctx);
			const outside = await server.client(stranger, ctx);
			const dm = await (await c.get(Direct, {})).open({ scope: workspace, peer: peer.person }, c);
			for (const denied of [dm, space, PI_WORKSPACE])
				await assert.rejects(c.get(ChannelPresence, { workspace: denied }));
			const here = await c.get(ChannelPresence, { workspace });
			const alone = async () =>
				assert.deepEqual(await until(here.people, (r) => r.length === 1, within("only observer", c)), [
					{ person: admin.person, name: admin.name },
				]);
			const together = async () =>
				assert.deepEqual(
					(await until(here.people, (r) => r.length === 2, within("two readers", c))).map((r) => r.person).sort(),
					[admin.person, peer.person].sort(),
				);
			await outside.root(async (p) => {
				await assert.rejects(p.get(ChannelPresence, { workspace }));
				const there = await p.get(ChannelPresence, { workspace: other });
				assert.deepEqual(await until(there.people, (r) => r.length === 1, within("other channel", p)), [
					{ person: stranger.person, name: stranger.name },
				]);
				await alone();
			}, ctx);
			const first = await server.client(peer, ctx);
			const second = await server.client(peer, ctx);
			await assert.rejects(
				first.root(async (a) => {
					await a.get(ChannelPresence, { workspace });
					await together();
					await second.root(async (b) => {
						const live = await b.get(ChannelPresence, { workspace });
						await until(live.people, (r) => r.some((row) => row.person === peer.person), within("second tab", b));
						await together();
					}, ctx);
					await together();
					// Close the WebSocket client with its presence reference still held.
					await first.close(ctx);
				}, ctx),
				{ code: "released", reason: "closed" },
			);
			await alone();
			const reconnected = await server.client(peer, ctx);
			await reconnected.root(async (p) => {
				const active = await p.get(ChannelPresence, { workspace });
				await together();
				await studio.unsetRole!({ party: { kind: "person", person: peer.person } }, c);
				await until(
					active.state,
					(s) => s.kind === "failed" || s.kind === "ended",
					within("presence withdrawn", p),
				);
				await alone();
				await assert.rejects(p.get(ChannelPresence, { workspace }));
			}, ctx);
		}, ctx);
	},
);
