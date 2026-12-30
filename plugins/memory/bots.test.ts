import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context, until, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Bot, BotProfile } from "../bots/contract.ts";
import { Library } from "./contract.ts";
import { OwnMemory } from "./own.ts";
import { worldOf } from "./page/world.ts";

test("bot memory follows its workspace, not the name, folder, enclosing project or chat", async (t) => {
	const plugins = [import.meta.dirname, join(import.meta.dirname, "../bots")];
	const server = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const client = await server.client(await owner(server, context), context);
	const parent = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const machine = await server.host.root(
		async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId,
		context,
	);
	const folder = { machine, folder: ids.folder(join(server.home, "shared")) };
	const location = { machine, folder: ids.folder(join(server.home, "other")) };
	await mkdir(folder.folder);
	await mkdir(location.folder);
	const things = await thingsStore(server.host, context);
	const start = async (to: WorkspaceId) => {
		const h = await testHarness(server, { plugins }, context);
		t.after(() => h.close(context));
		if (to !== parent) await things.moveWorkspace({ workspace: h.workspace, parent, to }, context);
		return {
			workspace: h.workspace,
			prompt: () => JSON.stringify([...h.sections()]),
			async call(...expressions: string[]) {
				const code = `const out=[]; for(const run of [${expressions.map((x) => `()=>tools.kavii__memory__tools__${x}`).join(",")}]){try{out.push(await run())}catch{out.push('denied')}}return out`;
				h.respond([
					fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("Done.")]),
				]);
				assert.equal((await h.ask("What are the trail rules?", context)).status, "done");
				return h.results().at(-1)!.text;
			},
		};
	};
	await client.root(async (ctx) => {
		const root = await ctx.get(Workspace, { workspace: parent });
		const { workspace: project } = await root.makeWorkspace!(
			{ kind: Project.name, name: "Trails", input: folder },
			ctx,
		);
		const home = await ctx.get(Workspace, { workspace: project });
		const make = async () =>
			(
				await home.makeWorkspace!(
					{
						kind: Bot.name,
						name: "Scout",
						input: { job: "Plan hikes", appearance: { shape: "ghost", color: "pink", face: "happy" }, folder },
					},
					ctx,
				)
			).workspace;
		const a = await make(),
			b = await make();
		const first = await start(a);
		const search = `search({query:'trail'})`;
		const save = `remember({scope:'project',topic:'trail',summary:'Trail must pass a waterfall',details:'Bring dry socks'})`;
		assert.match(await first.call(save), /waterfall/);
		assert.match(first.prompt(), /Bot memory: scope project means this bot/);
		const library = await ctx.get(Library, {});
		const [line] = await library.list({ project: `bot:${a}`, query: "", offset: 0 }, ctx);
		assert.ok(line);
		const id = line.id;
		const reads = [`read({id:'${id}'})`, `history({id:'${id}'})`];
		const writes = [
			`update({scope:'project',id:'${id}',revision:1,summary:'Changed',details:'',reason:'Test'})`,
			`forget({scope:'project',id:'${id}',revision:1,reason:'Test'})`,
		];
		const outside = await start(project);
		await outside.call(
			`remember({scope:'global',summary:'Prefer metric distances',details:''})`,
			`remember({scope:'project',summary:'Trail project uses SQLite',details:''})`,
		);
		const other = await start(b);
		for (const chat of [other, outside, await start(parent)]) {
			const result = await chat.call(search, ...reads, ...writes);
			assert.doesNotMatch(result + chat.prompt(), /waterfall|dry socks/);
			assert.equal(result.match(/denied/g)?.length, 4, result);
			assert.match(chat.prompt(), /metric distances/);
		}
		assert.doesNotMatch(other.prompt(), /SQLite/);
		assert.match(await other.call(save.replace("waterfall", "lake")), /lake/);
		const page = await ctx.get(OwnMemory, {});
		const notes = await until(
			page.notes,
			(ns) => ns.some((n) => n.title.includes("Scout")),
			within("bot groups", ctx),
		);
		const bots = notes.filter((n) => n.title.startsWith("Bot · Scout"));
		assert.equal(new Set(bots.map((n) => n.title)).size, 2);
		for (const bot of bots) {
			const preview = await page.tryOut({ note: bot.title, text: "trail" }, ctx);
			assert.deepEqual(
				preview.lines.map((l) => l.file),
				[bot.file],
			);
		}
		const profile = await ctx.get(BotProfile, { workspace: a });
		await profile.changeFolder!({ session: first.workspace, location }, ctx);
		await (await ctx.get(Workspace, { workspace: a })).setName!({ name: "Ranger" }, ctx);
		const renamed = await until(
			page.notes,
			(ns) => ns.some((n) => n.title.includes("Ranger")),
			within("rename", ctx),
		);
		const route = `bot_${a}`;
		for (const view of [notes, renamed])
			assert.match(worldOf(view, "You").places.get(route)!.memories[0].plain, /waterfall/);
		const next = await start(a);
		assert.notEqual(first.workspace, next.workspace);
		assert.match(await next.call(search, ...reads), /dry socks/);
		assert.match(next.prompt(), /waterfall/);
		assert.doesNotMatch(next.prompt(), /lake|SQLite/);
		assert.match(await next.call(save.replace("project", "global")), /denied/);
		await person(server, { name: "Guest", in: [next.workspace], role: "viewer" }, context);
		const shared = await next.call(search, ...reads, ...writes, save);
		assert.equal(shared.match(/denied/g)?.length, 6, shared);
		assert.doesNotMatch(next.prompt(), /Bot memory|metric distances|waterfall/);
	}, context);
});
