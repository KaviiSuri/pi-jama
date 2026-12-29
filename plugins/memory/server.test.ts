import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Library } from "./contract.ts";

test("agent saves and recalls, owner edits and deletes", async (t) => {
	const plugins = [import.meta.dirname];
	const server = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const person = await server.client(await owner(server, context), context);
	const h = await testHarness(server, { plugins }, context);
	t.after(() => h.close(context));
	const run = async (code: string) => {
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		assert.equal((await h.ask("Go on.", context)).status, "done");
		return h.results().at(-1)!.text;
	};
	const ns = "tools.kavii__memory__tools__";
	assert.match(
		await run(`return await ${ns}remember({scope:'global',summary:'Testing preference',details:'Use fixtures'})`),
		/Testing preference/,
	);
	assert.match(await run(`return await ${ns}search({query:'fixtures'})`), /Testing preference/);
	const prompt = JSON.stringify([...h.sections()]);
	assert.match(prompt, /Testing preference/);
	assert.doesNotMatch(prompt, /Use fixtures/);
	await person.root(async (ctx) => {
		const api = await ctx.get(Library, {});
		await api.projects({}, ctx);
		const [item] = await api.list({ project: "", query: "", offset: 0 }, ctx);
		assert.ok(item);
		const { id, revision } = item;
		await api.save({ id, revision, summary: "Changed", details: "Saved", pinned: true }, ctx);
		assert.equal((await api.history({ id }, ctx)).length, 2);
		assert.match(await run(`return await ${ns}read({id:'${id}'})`), /Saved/);
		assert.match(await run(`return await ${ns}history({id:'${id}'})`), /Use fixtures/);
		await api.save({ id, revision: 2, summary: "Changed", details: "Saved", pinned: false }, ctx);
		assert.match(
			await run(
				`return await ${ns}update({scope:'global',id:'${id}',revision:3,summary:'Revised',details:'New details',reason:'Correction'})`,
			),
			/Revised/,
		);
		assert.match(
			await run(`return await ${ns}forget({scope:'global',id:'${id}',revision:4,reason:'Superseded'})`),
			/Revised/,
		);
		assert.equal((await api.history({ id }, ctx))[0].archived, true);
		await api.restore({ id, revision: 5 }, ctx);
		assert.match(await run(`return await ${ns}read({id:'${id}'})`), /New details/);
		await api.remove({ id, revision: 6 }, ctx);
		assert.deepEqual(await api.history({ id }, ctx), []);
	}, context);
});

test("proactive policy and scoped recall across separate sessions", async (t) => {
	const plugins = [import.meta.dirname];
	const server = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const who = await owner(server, context);
	const makeProject = async (name: string) =>
		server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			return (
				await makeWorkspace(
					things,
					Project,
					{
						workspace: await things.pi({}, ctx),
						name,
						input: { folder: ids.folder(name === "mint" ? import.meta.dirname : "/tmp"), machine },
						by: { kind: "person", person: who.person },
					},
					ctx,
				)
			).workspace;
		}, context);
	const parent = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const mint = await makeProject("mint");
	const tea = await makeProject("tea");
	const things = await thingsStore(server.host, context);
	const start = async (project: typeof mint) => {
		const h = await testHarness(server, { plugins }, context);
		t.after(() => h.close(context));
		await things.moveWorkspace({ workspace: h.workspace, parent, to: project }, context);
		return h;
	};
	const first = await start(mint);
	const ns = "tools.kavii__memory__tools__";
	const code = `return [await ${ns}remember({scope:"global",topic:"review-format",summary:"Prefer terse reviews",details:"Across repositories"}),await ${ns}remember({scope:"project",topic:"test-fixtures",summary:"Mint uses SQLite",details:"Reset before each run"})]`;
	first.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	await first.ask("I prefer terse reviews everywhere. Mint uses SQLite for test fixtures.", context);
	assert.match(JSON.stringify([...first.sections()]), /proactively/);
	assert.match(first.results().at(-1)!.text, /Mint uses SQLite/);
	for (const project of [mint, tea]) {
		const h = await start(project);
		h.respond([fauxAssistantMessage([fauxText("OK")])]);
		await h.ask("Review the fixtures.", context);
		const prompt = JSON.stringify([...h.sections()]);
		assert.match(prompt, /Prefer terse reviews/);
		assert.equal(prompt.includes("Mint uses SQLite"), project === mint);
		assert.doesNotMatch(prompt, /Reset before/);
	}
});

for (const inherited of [true, false])
	test(
		(inherited ? "Inherited: " : "Direct: ") +
			"a second reader disables prompt, reads and writes and cannot open the owner's library",
		async (t) => {
			const plugins = [import.meta.dirname];
			const server = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, context);
			t.after(() => server.close(context));
			const who = await owner(server, context);
			const client = await server.client(who, context);
			const h = await testHarness(server, { plugins }, context);
			t.after(() => h.close(context));
			const call = async (code: string) => {
				h.respond([
					fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("Done.")]),
				]);
				await h.ask("Review.", context);
				return h.results().at(-1)!.text;
			};
			const ns = "tools.kavii__memory__tools__";
			assert.match(
				await call(
					`return await ${ns}remember({scope:'global',summary:'Private preference',details:'Private details'})`,
				),
				/Private preference/,
			);
			const list = () =>
				client.root(
					async (ctx) => (await ctx.get(Library, {})).list({ project: "", query: "", offset: 0 }, ctx),
					context,
				);
			const before = await list();
			const { id } = before[0];
			const guest = await person(
				server,
				{
					name: "Guest",
					in: [
						inherited
							? await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context)
							: h.workspace,
					],
					role: inherited ? "admin" : "viewer",
				},
				context,
			);
			const other = await server.client(guest, context);
			await assert.rejects(other.root(async (ctx) => (await ctx.get(Library, {})).history({ id }, ctx), context));
			const result = await call(`const results=[];for(const run of [
()=>${ns}search({query:""}),
()=>${ns}read({id:"${id}"}),
()=>${ns}history({id:"${id}"}),
()=>${ns}remember({scope:"global",summary:"Shared note",details:""}),
()=>${ns}update({scope:"global",id:"${id}",revision:1,summary:"Hijacked",details:"",reason:"Test"}),
()=>${ns}forget({scope:"global",id:"${id}",revision:1,reason:"Test"})]){
try{results.push(await run())}catch(e){results.push("denied")}}
return results`);
			assert.doesNotMatch(JSON.stringify([...h.sections()]), /Private preference|proactively/);
			assert.doesNotMatch(result, /Private preference|Private details/);
			assert.equal(result.match(/denied/g)?.length, 6, result);
			assert.deepEqual(await list(), before);
			if (!inherited) {
				// Another private session remains usable even though the guest has a role elsewhere.
				const separate = await testHarness(server, { plugins }, context);
				t.after(() => separate.close(context));
				separate.respond([fauxAssistantMessage([fauxText("OK")])]);
				await separate.ask("Review.", context);
				assert.match(JSON.stringify([...separate.sections()]), /Private preference/);
				// Even a second admitted owner gets a different library, including direct ID operations.
				await (await thingsStore(server.host, context)).setOwner({ person: guest.person, owner: true }, context);
				await other.root(async (ctx) => {
					const api = await ctx.get(Library, {});
					assert.deepEqual(await api.list({ project: "", query: "", offset: 0 }, ctx), []);
					assert.deepEqual(await api.history({ id }, ctx), []);
					await assert.rejects(api.remove({ id, revision: 1 }, ctx));
				}, context);
				assert.deepEqual(await list(), before);
			}
		},
	);
