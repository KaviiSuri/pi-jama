// An agent's question on a real temporary Pi: it is in the Inbox, and the answer's words reach the agent, also when the
// server restarted in between. Pi's own long question is turned away.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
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
import { setupCopy } from "../../board/test/script.ts";

import { clarification, destination } from "../wait-what.ts";

const ROOT = await setupCopy();
type Root = Ctx<PiRoamPrincipal>;
let t: TestServer;
let owner: PagePerson;
let place: WorkspaceId;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const by = { kind: "person", person: owner.person } as const;
		const input = { folder: ids.folder("/tmp"), machine };
		place = (await makeWorkspace(things, Project, { workspace: await things.pi({}, ctx), name: "P", input, by }, ctx))
			.workspace;
	}, context);
});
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

it("keeps clarification separate from the answer across a restart and rejects long questions", async () => {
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
			"A simpler explanation.",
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
		await withTicks(await ctx.get(AgentConversation, target), "send")!.submit(clarification(row.description), ctx);
		for (let i = 0; i < 100 && !(await said(session, ctx)).includes("A simpler explanation."); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		const clarified = await said(session, ctx);
		assert.match(clarified, /pi.prompt.skill/);
		assert.match(clarified, /@wait-what Re-explain this Inbox request here: .*Which color/);
		assert.match(clarified, /A simpler explanation/);
		assert.equal((await waiting(ctx))[0]?.request, row.request);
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
});
