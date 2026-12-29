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

it("resumes the same private session across tabs, reconnects, archive and restore", async (t) => {
	const server = await testServer({ plugins: [fileURLToPath(new URL("..", import.meta.url))] }, context);
	t.after(() => server.close(context));
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const me = await owner(server, context);
	const input = { job: "Help", appearance: { shape: "round", color: "blue", face: "happy" } };
	const { workspace, first, other } = await (await server.client(me, context)).root(async (ctx) => {
		const home = await ctx.get(Workspace, { workspace: pi });
		const { workspace } = await home.makeWorkspace!({ kind: Bot.name, name: "Milo", input }, ctx);
		const place = await ctx.get(Workspace, { workspace });
		const profile = await ctx.get(BotProfile, { workspace });
		await profile.update!({ paused: true }, ctx);
		assert.deepEqual(await profile.openChat!({}, ctx), {});
		await profile.update!({ paused: false }, ctx);
		const results = await Promise.all(Array.from({ length: 6 }, () => profile.openChat!({}, ctx)));
		const first = results[0]?.session;
		assert.ok(first && results.every((r) => r.session === first));
		assert.equal((await until(place.children, (c) => c.rows.length > 0, ctx)).rows.length, 1);
		const { workspace: other } = await place.makeWorkspace!(
			{ kind: SessionWorkspace.name, name: "Debug", input: { shared: false } },
			ctx,
		);
		assert.equal((await profile.openChat!({}, ctx)).session, first);
		await place.archiveWorkspace!({ workspace: first, archived: true }, ctx);
		assert.equal((await profile.openChat!({}, ctx)).session, other);
		await place.archiveWorkspace!({ workspace: first, archived: false }, ctx);
		return { workspace, first, other };
	}, context);
	await (await server.client(me, context)).root(async (ctx) => {
		const profile = await ctx.get(BotProfile, { workspace });
		assert.equal((await profile.openChat!({}, ctx)).session, other);
		const place = await ctx.get(Workspace, { workspace });
		assert.deepEqual(
			new Set((await until(place.children, () => true, ctx)).rows.map((r) => r.workspace)),
			new Set([first, other]),
		);
	}, context);
	const editor = await person(server, { name: "Editor", in: [workspace], role: "editor" }, context);
	await (await server.client(editor, context)).root(async (ctx) => {
		const profile = await ctx.get(BotProfile, { workspace });
		const mine = await profile.openChat!({}, ctx);
		assert.ok(mine.session && mine.session !== first && mine.session !== other);
		assert.deepEqual(await profile.openChat!({}, ctx), mine);
	}, context);
	await (await server.client(me, context)).root(async (ctx) => {
		const profile = await ctx.get(BotProfile, { workspace });
		assert.equal((await profile.openChat!({}, ctx)).session, other);
	}, context);
	const viewer = await person(server, { name: "Reader", in: [workspace], role: "viewer" }, context);
	await (await server.client(viewer, context)).root(async (ctx) => {
		const profile = await ctx.get(BotProfile, { workspace });
		assert.deepEqual(await profile.openChat!({}, ctx), {});
	}, context);
});

it("adopts legacy sessions deterministically, skips unrelated places and recovers after deletion", async (t) => {
	const server = await testServer({ plugins: [fileURLToPath(new URL("..", import.meta.url))] }, context);
	t.after(() => server.close(context));
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const client = await server.client(await owner(server, context), context);
	await client.root(async (ctx) => {
		const home = await ctx.get(Workspace, { workspace: pi });
		const legacy = {
			kind: Bot.name,
			name: "Legacy",
			input: { job: "Help", appearance: { shape: "round", color: "blue", face: "happy" } },
		};
		const { workspace } = await home.makeWorkspace!(legacy, ctx);
		const bot = await ctx.get(Workspace, { workspace });
		const nested = await bot.makeWorkspace!(legacy, ctx);
		const first = await bot.makeWorkspace!({ kind: SessionWorkspace.name, name: "Old", input: {} }, ctx);
		const second = await bot.makeWorkspace!({ kind: SessionWorkspace.name, name: "Debug", input: {} }, ctx);
		const profile = await ctx.get(BotProfile, { workspace });
		await profile.update!({ paused: true }, ctx);
		assert.equal((await profile.openChat!({}, ctx)).session, first.workspace);
		await bot.removeWorkspace!({ workspace: first.workspace }, ctx);
		assert.equal((await profile.openChat!({}, ctx)).session, second.workspace);
		await bot.archiveWorkspace!({ workspace: second.workspace, archived: true }, ctx);
		assert.deepEqual(await profile.openChat!({}, ctx), {});
		await profile.update!({ paused: false }, ctx);
		const replacement = await profile.openChat!({}, ctx);
		assert.ok(
			replacement.session && replacement.session !== second.workspace && replacement.session !== nested.workspace,
		);
		await bot.archiveWorkspace!({ workspace: second.workspace, archived: false }, ctx);
		assert.deepEqual(await profile.openChat!({}, ctx), replacement);
		assert.equal(
			(await until(bot.children, (c) => c.rows.length === 3, within("restored history", ctx))).rows.length,
			3,
		);
	}, context);
});
