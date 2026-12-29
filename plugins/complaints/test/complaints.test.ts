// Agents complain on a real temporary Pi: from a script, counted together by what it is about, and marked as fixed without
// losing what came in meanwhile.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { setupCopy } from "../../../derived/board/test/script.ts";
import { Box, ComplaintTools, groupsOf } from "../contract.ts";

const ROOT = await setupCopy();
let t: TestServer;
let h: TestHarness;
let owner: PagePerson;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

const NS = "tools.kavii__complaints__triage__";
/** A turn of the agent that runs `code`; what the code returned. */
async function run(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go on.", context)).status, "done");
	return h.results().at(-1)!.text;
}
const prompt = () => JSON.stringify([...h.sections()]);
const asOwner = async <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	(await t.client(owner, context)).root(fn, context);

it("counts complaints about the same thing together, and a fix leaves what came in after it was looked at", async () => {
	const boxId = await t.host.root(
		async (ctx) =>
			(
				await makeThing(
					await ctx.get(Things, {}),
					ComplaintTools,
					{
						workspace: h.workspace,
						name: "Complaint box",
						input: { disabled: [] },
						by: { kind: "person", person: owner.person },
					},
					ctx,
				)
			).thing,
		context,
	);
	await h.held(boxId, () => true, context);
	const complain = (about: string, problem: string, cost: string) =>
		`await ${NS}complain(${JSON.stringify({ about, problem, cost })});`;
	const listed = await run(
		`${complain("other", "Unclear.", "annoyance")}
${complain("tasks__start", "It said nothing.", "annoyance")}
${complain("`Tasks__start`", "It failed.", "blocked")}
return await ${NS}list({});`,
	);
	const { complaints } = JSON.parse(listed.slice(listed.indexOf("{"))) as {
		complaints: { about: string; times: number; worst: string; seen: string }[];
	};
	assert.deepEqual(
		complaints.map(({ times, worst }) => [times, worst]),
		[
			[2, "blocked"],
			[1, "annoyance"],
		],
	);
	assert.match(prompt(), /gets in your way/, "agents are told when to complain");

	await run(complain("tasks__start", "Again.", "detour"));
	await asOwner(async (ctx) => {
		const box = await ctx.get(Box, {});
		await box.fix({ about: "tasks__start", seen: complaints[0]!.seen }, ctx);
		const open = await until(box.open, (now) => now.length === 2, within("fixed", ctx));
		assert.deepEqual(open.map((each) => each.problem).sort(), ["Again.", "Unclear."]);
		await box.reopen({ about: "tasks__start" }, ctx);
		const again = await until(box.open, (now) => now.length === 4, within("reopened", ctx));
		assert.equal(groupsOf(again)[0]!.complaints.length, 3);
	});
});

it("says nothing about complaining where the tool is switched off", async () => {
	const thing = await t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const asked = { workspace: h.workspace, name: "Off", input: { disabled: ["complain" as const] }, by };
		return (await makeThing(await ctx.get(Things, {}), ComplaintTools, asked, ctx)).thing;
	}, context);
	await h.held(thing, () => true, context);
	assert.match(await run(`return Object.keys(tools).includes("kavii__complaints__triage__list");`), /true/);
	assert.ok(prompt().length > 0);
	assert.doesNotMatch(prompt(), /gets in your way/);
});

it("submits from outside Ops without exposing triage with the box only in Ops", async () => {
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const from = await things.pi({}, ctx);
		const by = { kind: "person", person: owner.person } as const;
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{ workspace: from, name: "Ops", input: { folder: ids.folder(ROOT), machine }, by },
			ctx,
		);
		await makeThing(things, ComplaintTools, { workspace, name: "Complaint box", input: { disabled: [] }, by }, ctx);
	}, context);
	const result = await run(
		`await ${NS}complain({about:"outside",problem:"test",cost:"detour"}); return Object.keys(tools).filter(k=>k.startsWith("kavii__complaints__"));`,
	);
	assert.match(result, /triage__complain/);
	assert.doesNotMatch(result, /triage__(list|fix)/);
	assert.match(prompt(), /gets in your way/);
	await asOwner(async (ctx) => {
		const box = await ctx.get(Box, {});
		const open = await until(box.open, (rows) => rows.length === 1, within("submitted", ctx));
		assert.equal(open[0]?.about, "outside");
	});
});
