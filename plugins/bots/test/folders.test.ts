import assert from "node:assert/strict";
import { mkdir, readdir, readFile, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Bot, BotProfile } from "../contract.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const input = { job: "Help", appearance: { shape: "ghost", color: "pink", face: "happy" } };
type Client = Ctx<PiRoamPrincipal>;
async function agent(workspace: WorkspaceId, ctx: Client) {
	const list = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "here" });
	const [row] = (await until(list.list, (l) => l.rows.length > 0, within("agent", ctx))).rows;
	return ctx.get(AgentKind.contract, { workspace, thing: idOf(AgentKind, row!)! });
}
async function run(workspace: WorkspaceId, ctx: Client) {
	const ref = await agent(workspace, ctx);
	const conversation = (await until(ref.main, (k) => k !== null, within("main", ctx)))!;
	const chat = await ctx.get(AgentConversation, { session: sessionOf(workspace), conversation });
	await chat.submit!({ parts: ["Check folder"], whenBusy: "steer", requestId: "check" }, ctx);
	for (let i = 0; i < 120; i++) {
		const transcript = JSON.stringify(await chat.entries!({ limit: 20, order: "ascending" }, ctx));
		if (transcript.includes("Finished.")) return;
		await delay(100);
	}
	assert.fail("Worker did not finish");
}

it("runs real tools in a shared bot home and reopens it across a server restart", async (t) => {
	let server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const me = await owner(server, context);
	const home = join(server.home, "Bots", "Scout");
	const provider = await testModelProvider(
		server,
		{
			workspace: pi,
			by: me,
			script: [
				callAnswer("bash", { command: "if test -f where; then cat where > shared; else pwd > where; fi" }),
				"Finished.",
			],
		},
		context,
	);
	const { workspace, session } = await (await server.client(me, context)).root(async (ctx) => {
		const global = await ctx.get(Workspace, { workspace: pi });
		const list = await ctx.get(ThingsList, { workspace: pi, kind: SessionDefaultsKind.name, from: "here" });
		const [row] = (await until(list.list, (l) => l.rows.length > 0, within("global defaults", ctx))).rows;
		const defaults = await ctx.get(SessionDefaultsKind.contract, {
			workspace: pi,
			thing: idOf(SessionDefaultsKind, row!)!,
		});
		await defaults.setFields!(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" }, shared: false },
			ctx,
		);
		const { workspace } = await global.makeWorkspace!({ kind: Bot.name, name: "Scout", input }, ctx);
		const profile = await ctx.get(BotProfile, { workspace });
		const { session } = await profile.openChat!({}, ctx);
		assert.ok(session);
		await run(session, ctx);
		assert.equal((await readFile(join(home, "where"), "utf8")).trim(), home);
		const bot = await ctx.get(Workspace, { workspace });
		await bot.setName!({ name: "New name" }, ctx);
		const second = await bot.makeWorkspace!({ kind: SessionWorkspace.name, name: "Second", input: {} }, ctx);
		await run(second.workspace, ctx);
		assert.equal((await readFile(join(home, "shared"), "utf8")).trim(), home);
		assert.ok(!(await readdir(home)).includes(".git"));
		return { workspace, session };
	}, context);
	server = await server.restart(context);
	await (await server.client(me, context)).root(async (ctx) => {
		const profile = await ctx.get(BotProfile, { workspace });
		assert.deepEqual(await profile.openChat!({}, ctx), { session });
		assert.equal((await until((await agent(session, ctx)).location, () => true, ctx))?.folder, home);
		const global = await ctx.get(Workspace, { workspace: pi });
		await global.archiveWorkspace!({ workspace, archived: true }, ctx);
		assert.equal((await readFile(join(home, "where"), "utf8")).trim(), home);
	}, context);
});

it("chooses an existing folder and switches only the confirmed scratch primary and future sessions", async (t) => {
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const machine = await server.host.root(
		async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId,
		context,
	);
	const folder = { machine, folder: ids.folder(join(server.home, "My notes")) };
	const location = { machine, folder: ids.folder(join(server.home, "Other")) };
	await mkdir(folder.folder);
	await mkdir(location.folder);
	const me = await owner(server, context);
	const provider = await testModelProvider(
		server,
		{ workspace: pi, by: me, script: [callAnswer("bash", { command: "pwd > changed" }), "Finished."] },
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" };
	const workspace = await (await server.client(me, context)).root(async (ctx) => {
		const global = await ctx.get(Workspace, { workspace: pi });
		const make = (choice: typeof folder) =>
			global.makeWorkspace!({ kind: Bot.name, name: "Notes", input: { ...input, folder: choice } }, ctx);
		await assert.rejects(make({ ...folder, machine: "remote" as MachineId }));
		await assert.rejects(make({ ...folder, folder: `${folder.folder}/../Other` as typeof folder.folder }));
		await assert.rejects(make({ ...folder, folder: ids.folder(join(server.home, "missing")) }));
		const { workspace } = await make(folder);
		const bot = await ctx.get(Workspace, { workspace });
		const chat = async (input: object) =>
			(await bot.makeWorkspace!({ kind: SessionWorkspace.name, name: "Chat", input }, ctx)).workspace;
		const session = await chat({ location: null, model });
		const other = await chat({});
		const profile = await ctx.get(BotProfile, { workspace });
		assert.deepEqual(await profile.primary!({}, ctx), { session });
		const first = await agent(session, ctx);
		const old = (await until(first.location, () => true, ctx))!;
		assert.notEqual(old.folder, folder.folder);
		await writeFile(join(old.folder, "keep"), "history");
		await assert.rejects(profile.changeFolder!({ session: other, location }, ctx));
		await assert.rejects(
			profile.changeFolder!(
				{ session, location: { machine, folder: ids.folder(join(server.home, "missing")) } },
				ctx,
			),
		);
		assert.deepEqual(first.location.value, old);
		await profile.changeFolder!({ session, location }, ctx);
		assert.deepEqual(await profile.openChat!({}, ctx), { session });
		assert.deepEqual(
			await until(first.location, (l) => l?.folder === location.folder, within("changed", ctx)),
			location,
		);
		assert.deepEqual(await until(first.model, () => true, ctx), model);
		await run(session, ctx);
		assert.equal((await readFile(join(location.folder, "changed"), "utf8")).trim(), location.folder);
		assert.equal(await readFile(join(old.folder, "keep"), "utf8"), "history");
		assert.deepEqual(await until((await agent(other, ctx)).location, () => true, ctx), folder);
		assert.deepEqual(await until((await agent(await chat({}), ctx)).location, () => true, ctx), location);
		return workspace;
	}, context);
	const reader = await person(server, { name: "Viewer", in: [workspace], role: "viewer" }, context);
	await (await server.client(reader, context)).root(async (ctx) => {
		const profile = await ctx.get(BotProfile, { workspace });
		assert.equal(withTicks(profile, "edit"), undefined);
	}, context);
});

it("allocates distinct safe directories without following a symlinked Bots root", async (t) => {
	const server = await testServer({ plugins: [root] }, context);
	t.after(() => server.close(context));
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const bots = join(server.home, "Bots");
	await (await server.client(await owner(server, context), context)).root(async (ctx) => {
		const global = await ctx.get(Workspace, { workspace: pi });
		const make = () => global.makeWorkspace!({ kind: Bot.name, name: "../../Scout", input }, ctx);
		await symlink(server.home, bots, "dir");
		await assert.rejects(make());
		assert.deepEqual(await readdir(server.home), ["Bots"]);
		await unlink(bots);
		await mkdir(join(bots, "Scout"), { recursive: true });
		await Promise.all([make(), make()]);
		assert.deepEqual((await readdir(bots)).sort(), ["Scout", "Scout-2", "Scout-3"]);
	}, context);
});
