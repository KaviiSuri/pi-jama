import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Bot, BotProfile, BotView } from "../contract.ts";

it("makes a private bot whose native job follows edits in either editor and reaches child chats", async (t) => {
	const server = await testServer({ plugins: [fileURLToPath(new URL("..", import.meta.url))] }, context);
	t.after(() => server.close(context));
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const client = await server.client(await owner(server, context), context);
	const place = await client.root(async (ctx) => {
		const home = await ctx.get(Workspace, { workspace: pi });
		const input = { job: "Summarize the news", appearance: { shape: "round", face: "happy", color: "blue" } };
		const { workspace } = await home.makeWorkspace!({ kind: Bot.name, name: "Reporter", input }, ctx);
		const bot = await ctx.get(Workspace, { workspace });
		const info = await until(bot.info, (i) => i.present, within("bot", ctx));
		assert.ok(info.present && info.private);
		assert.deepEqual(info.opensWith, { kind: "view", view: BotView });
		await bot.setName!({ name: "Beacon" }, ctx);
		await until(bot.info, (i) => i.name === "Beacon", within("native rename", ctx));
		const remote = await ctx.get(BotProfile, { workspace });
		const profile = withTicks(remote, "edit")!;
		assert.deepEqual(await until(remote.profile, () => true, within("profile", ctx)), { ...input, paused: false });
		await assert.rejects(profile.update({ job: "  ", paused: true }, ctx));
		const job = "Explain local news";
		const appearance = { ...input.appearance, color: "green" };
		await profile.update({ job, appearance, paused: true }, ctx);
		assert.deepEqual(await until(remote.profile, (p) => p.job === job && p.paused, within("edit", ctx)), {
			job,
			appearance,
			paused: true,
		});
		await profile.update({ paused: false }, ctx);
		const list = await ctx.get(ThingsList, { workspace, kind: InstructionsKind.name, from: "here" });
		const [row] = (await until(list.list, () => true, ctx)).rows;
		assert.ok(row?.fixed);
		const thing = idOf(InstructionsKind, row)!;
		const instructions = withTicks(await ctx.get(InstructionsKind.contract, { workspace, thing }), "edit")!;
		assert.equal(await until(instructions.text, () => true, ctx), job);
		const revised = "Cover the election";
		await instructions.set({ text: revised }, ctx);
		assert.deepEqual(await until(remote.profile, (p) => p.job === revised && !p.paused, within("native edit", ctx)), {
			job: revised,
			appearance,
			paused: false,
		});
		const chat = await bot.makeWorkspace!({ kind: SessionWorkspace.name, name: "Chat", input: {} }, ctx);
		const inherited = await ctx.get(ThingsList, {
			workspace: chat.workspace,
			kind: InstructionsKind.name,
			from: "above",
		});
		await until(inherited.list, (l) => l.rows.some((r) => r.thing === thing && r.letIn), within("job in chat", ctx));
		return workspace;
	}, context);
	const outsider = await person(server, { name: "Neighbor", in: [pi] }, context);
	await (await server.client(outsider, context)).root(async (ctx) => {
		const home = await ctx.get(Workspace, { workspace: pi });
		const children = await until(home.children, () => true, within("parent", ctx));
		assert.ok(!children.rows.some((r) => r.workspace === place));
		await assert.rejects(ctx.get(BotProfile, { workspace: place }));
	}, context);
	const reader = await person(server, { name: "Viewer", in: [place], role: "viewer" }, context);
	await (await server.client(reader, context)).root(async (ctx) => {
		const remote = await ctx.get(BotProfile, { workspace: place });
		assert.equal((await until(remote.profile, () => true, within("viewer", ctx))).job, "Cover the election");
		assert.equal(withTicks(remote, "edit"), undefined);
	}, context);
});
