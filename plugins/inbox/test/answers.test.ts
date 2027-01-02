// An agent's question on a real temporary Pi: it is in the Inbox, and the answer's words reach the agent, also when the
// server restarted in between. Pi's own long question is turned away.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Explanation, QuestionOrigin } from "../own.ts";
import { clarification, destination } from "../wait-what.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
type Root = Ctx<PiRoamPrincipal>;
let t: TestServer;
let owner: PagePerson;
let place: WorkspaceId;

async function start(root: string) {
	t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const by = { kind: "person", person: owner.person } as const;
		const input = { folder: ids.folder("/tmp"), machine };
		place = (await makeWorkspace(things, Project, { workspace: await things.pi({}, ctx), name: "P", input, by }, ctx))
			.workspace;
	}, context);
}
afterEach(async () => void (await t?.close(context)));

const asOwner = async <T>(fn: (ctx: Root) => Promise<T>): Promise<T> =>
	(await t.client(owner, context)).root(fn, context);

async function conversation(session: SessionId, ctx: Root) {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("main", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

const said = async (session: SessionId, ctx: Root) =>
	JSON.stringify(
		await withTicks(await conversation(session, ctx), "read")!.entries({ limit: 50, order: "ascending" }, ctx),
	);

// Frozen v1 storage writer. Uses only asks-store/asks, before the optional origins side table existed.
const legacy = `
import {allow,constant,deny,method,obj,str,SessionId} from "@earendil-works/pi-roam/v1";
import {AskDesk} from "./own.ts";
import {inboxPlugin} from "./plugin.ts";
const fields={request:str(),session:SessionId,question:str()};
const rows=inboxPlugin.table("asks",{version:1,columns:fields,key:["request"]});
const store=inboxPlugin.local("asks-store",{version:1,params:{},members:{put:method(obj(fields))}});
export function serveAnswers(host){
 host.serve(store,(_,self)=>{const asks=self.table(rows);return {put:(row,ctx)=>self.tx(async tx=>{tx.put(asks,row);return null},ctx)}});
 host.serve(AskDesk,({session},_,__,self)=>{const writer=self.get(store,{});return {follow:({question,request},ctx)=>writer.put({question,request,session},ctx)}},
 {admit:({session},p)=>constant(p.kind==="worker"&&p.session===session?allow({}):deny("session only"))});
}`;
for (const upgrade of [false, true])
	it(
		upgrade
			? "delivers a v1 pending ask after upgrade with no origin or Chat SDK installed"
			: "brings the answer's words back to the agent, across a restart, and turns Pi's own long question away",
		async (test) => {
			const root = upgrade ? await mkdtemp(join(tmpdir(), "inbox-v1-")) : ROOT;
			if (upgrade) {
				test.after(() => rm(root, { recursive: true, force: true }));
				await cp(ROOT, root, { recursive: true });
				await writeFile(join(root, "answers.ts"), legacy);
			}
			await start(root);
			const session = await asOwner(async (ctx) => {
				const script = [
					callAnswer("codemode", {
						code: `try { await tools.pi__things__workspace__ask({ question: "Long one" }); return "asked"; } catch (error) { return "refused: " + error; }`,
					}),
					callAnswer("codemode", {
						code: `try{await tools.kavii__inbox__tools__ask({question:"Missing?",artifact:{document:"00000000-0000-0000-0000-000000000000",evidence:"Missing"}});return "raised"}catch{return "blocked missing reference"}`,
					}),
					callAnswer("codemode", {
						code: `const {document}=await tools.pi__markdown_documents__document__make({name:"Indicator test",markdown:"# Indicator test\\n\\nObserve the light after reconnecting."});
		 return await tools.kavii__inbox__tools__ask({question:"Which color?",options:["Red","Blue"],recommended:1,artifact:{document,evidence:"The offline check passed.",test:{steps:["Reconnect the cable.","Check the indicator."],expected:"A steady blue light."}}});`,
					}),
					"Waiting.",
					"Thanks.",
				];
				const provider = await testModelProvider(t, { workspace: place, by: owner, script }, ctx);
				const list = await ctx.get(ThingsList, { workspace: place, kind: SessionDefaultsKind.name, from: "here" });
				const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the defaults", ctx))).rows;
				const at = { workspace: place, thing: idOf(SessionDefaultsKind, row!)! };
				const defaults = withTicks(await ctx.get(SessionDefaultsKind.contract, at), "edit")!;
				await defaults.setFields({ model: { provider, model: ids.model("faux-1"), thinking: "off" } }, ctx);
				const things = { kind: SessionWorkspace.name, name: "Chat", input: {} };
				const made = sessionOf(
					(await (await ctx.get(Workspace, { workspace: place })).makeWorkspace!(things, ctx)).workspace,
				);
				const talk = withTicks(await conversation(made, ctx), "send")!;
				await talk.submit({ parts: ["Paint it"], whenBusy: "steer", requestId: "one" }, ctx);
				return made;
			});
			const waiting = async (ctx: Root) =>
				(await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx)).rows;
			await asOwner(async (ctx) => {
				for (let i = 0; i < 100 && (await waiting(ctx)).length === 0; i++)
					await new Promise((resolve) => setTimeout(resolve, 100));
				const rows = await waiting(ctx);
				assert.deepEqual(
					rows.map((row) => row.description),
					["Which color?"],
				);
				assert.match(await said(session, ctx), /blocked missing reference/);
				assert.match(JSON.stringify(rows[0]!.input), /A steady blue light/);
				assert.match(await said(session, ctx), /refused: .*kavii__inbox__tools__ask/);
			});
			if (upgrade) await cp(join(ROOT, "answers.ts"), join(root, "answers.ts"));
			t = await t.restart(context);
			await asOwner(async (ctx) => {
				const [row] = await waiting(ctx);
				const origin = await t.host.root(
					async (r) => (await r.get(QuestionOrigin, {})).read({ request: row!.request }, r),
					context,
				);
				if (upgrade) assert.equal(origin, null);
				else {
					assert.equal(origin?.session, session);
					assert.equal(origin?.source, undefined);
				}
				await withTicks(await ctx.get(Request, { request: row!.request }), "respond")!.answer(
					{ answer: { text: "Blue" } },
					ctx,
				);
				for (let i = 0; i < 100 && !(await said(session, ctx)).includes("Thanks."); i++)
					await new Promise((resolve) => setTimeout(resolve, 100));
				const all = await said(session, ctx);
				assert.equal(all.match(/Answer to “Which color\?”: Blue/g)?.length, 1);
				assert.ok(all.includes("Thanks."), "the answer starts a turn");
			});
		},
	);

it("keeps clarification separate from the answer across a restart and rejects long questions", async () => {
	const token = crypto.randomUUID();
	await start(ROOT);
	const session = await asOwner(async (ctx) => {
		const script = [
			callAnswer("codemode", {
				code: `try { await tools.pi__things__workspace__ask({ question: "Long one" }); return "asked"; } catch (error) { return "refused: " + error; }`,
			}),
			callAnswer("codemode", {
				code: `try{await tools.kavii__inbox__tools__ask({question:"Missing?",artifact:{document:"00000000-0000-0000-0000-000000000000",evidence:"Missing"}});return "raised"}catch{return "blocked missing reference"}`,
			}),
			callAnswer("codemode", {
				code: `const {document}=await tools.pi__markdown_documents__document__make({name:"Indicator test",markdown:"# Indicator test\\n\\nObserve the light after reconnecting."});
 return await tools.kavii__inbox__tools__ask({question:"Which color?",artifact:{document,evidence:"The offline check passed.",test:{steps:["Reconnect the cable.","Check the indicator."],expected:"A steady blue light."}}});`,
			}),
			"Waiting.",
			callAnswer("codemode", {
				code: `return await tools.kavii__inbox__tools__clarify({token:"${token}",text:"Which color should the light show?"})`,
			}),
			"",
			"Thanks.",
		];
		const provider = await testModelProvider(t, { workspace: place, by: owner, script }, ctx);
		const list = await ctx.get(ThingsList, { workspace: place, kind: SessionDefaultsKind.name, from: "here" });
		const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the defaults", ctx))).rows;
		const at = { workspace: place, thing: idOf(SessionDefaultsKind, row!)! };
		const defaults = withTicks(await ctx.get(SessionDefaultsKind.contract, at), "edit")!;
		await defaults.setFields({ model: { provider, model: ids.model("faux-1"), thinking: "off" } }, ctx);
		const things = { kind: SessionWorkspace.name, name: "Chat", input: {} };
		const made = sessionOf(
			(await (await ctx.get(Workspace, { workspace: place })).makeWorkspace!(things, ctx)).workspace,
		);
		const talk = withTicks(await conversation(made, ctx), "send")!;
		await talk.submit({ parts: ["Paint it"], whenBusy: "steer", requestId: "one" }, ctx);
		return made;
	});
	const waiting = async (ctx: Root) =>
		(await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx)).rows;
	await asOwner(async (ctx) => {
		for (let i = 0; i < 100 && (await waiting(ctx)).length === 0; i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		const rows = await waiting(ctx);
		assert.deepEqual(
			rows.map((row) => row.description),
			["Which color?"],
		);
		assert.match(await said(session, ctx), /blocked missing reference/);
		assert.match(JSON.stringify(rows[0]!.input), /A steady blue light/);
		assert.match(await said(session, ctx), /refused: .*kavii__inbox__tools__ask/);
	});
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		const [row] = await waiting(ctx);
		assert.ok(row);
		const target = destination(row);
		assert.ok(target);
		assert.equal(target.session, session);
		const desk = await ctx.get(Explanation, { request: row.request });
		await desk.access({ token }, ctx);
		await withTicks(await ctx.get(AgentConversation, target), "send")!.submit(
			clarification(row.description, token),
			ctx,
		);
		for (let i = 0; i < 100 && !(await desk.access({}, ctx)).text; i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		const clarified = await said(session, ctx);
		assert.match(clarified, /pi.prompt.skill/);
		assert.match(clarified, /@wait-what Inbox clarification.*Which color/);
		assert.equal((await desk.access({}, ctx)).text, "Which color should the light show?");
		assert.deepEqual(
			(await waiting(ctx)).map((r) => r.request),
			[row.request],
		);
		assert.match(clarified, /Do not create another request or reply in chat/);
		await withTicks(await ctx.get(Request, { request: row!.request }), "respond")!.answer(
			{ answer: { text: "Blue" } },
			ctx,
		);
		for (let i = 0; i < 100 && !(await said(session, ctx)).includes("Thanks."); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		await assert.rejects(desk.access({ token: crypto.randomUUID() }, ctx));
		const all = await said(session, ctx);
		assert.equal(all.match(/Answer to “Which color\?”: Blue/g)?.length, 1);
		assert.ok(all.includes("Thanks."), "the answer starts a turn");
	});
});
