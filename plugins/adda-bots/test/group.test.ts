import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as ctx,
	idOf,
	PI_WORKSPACE,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../../adda/contract.ts";
import { Groups } from "../../adda/group.ts";
import { Bot } from "../../bots/contract.ts";
import { Access } from "../contract.ts";

it(
	"even a participating owner cannot grant a bot access to a group as a channel or pair",
	{ timeout: 20000 },
	async (t) => {
		const plugins = ["bots", "adda", "adda-bots"].map((name) => join(import.meta.dirname, "../..", name));
		const server = await testServer({ plugins }, ctx);
		t.after(() => server.close(ctx));
		const me = await owner(server, ctx);
		await (await server.client(me, ctx)).root(async (c) => {
			const home = await c.get(Workspace, { workspace: PI_WORKSPACE });
			const { workspace: bot } = await home.makeWorkspace!(
				{
					kind: Bot.name,
					name: "Echo",
					input: { job: "Listen", appearance: { shape: "round", color: "blue", face: "happy" } },
				},
				c,
			);
			const { workspace: scope } = await home.makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c);
			const peers = await Promise.all(
				["Ann", "Bob"].map(
					async (name) => (await person(server, { name, in: [scope], role: "participant" }, ctx)).person,
				),
			);
			const workspace = await (await c.get(Groups, {})).open({ scope, peers }, c);
			const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
			const thing = idOf(Log, (await until(list.list, (r) => !!r.rows.length, within("group log", c))).rows[0]!)!;
			const held = withTicks(await c.get(Log.contract, { workspace, thing }), "write")!;
			const text = "Private group";
			const root = await held.send({ text, request: "one" }, c);
			const access = await c.get(Access, { bot });
			const target = { channel: workspace, thing, root, name: "Echo" };
			await assert.rejects(access.grant(target, c));
			await assert.rejects(access.grant({ ...target, channel: scope }, c));
			await assert.rejects(
				access.grant({ ...target, selection: { peer: peers[0]!, items: [{ reply: 0, text }] } }, c),
			);
			assert.deepEqual(await held.thread({ root, before: 9 }, c), []);
		}, ctx);
	},
);
