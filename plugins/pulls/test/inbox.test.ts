import assert from "node:assert/strict";
import { cp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	RequestInbox,
	sessionOf,
	ThingsList,
	until,
	Workspace,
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
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { setupCopy } from "../../board/test/script.ts";
import { Inspect } from "../contract.ts";

it("two successful create calls in one chat raise just one dismissal-only request", async () => {
	const root = await setupCopy();
	for (const dir of ["plugins/pulls", "vendor/pulls"])
		await cp(new URL(`../../../${dir}`, import.meta.url), join(root, dir), { recursive: true });
	const gh = join(root, "gh");
	await writeFile(gh, "#!/bin/sh\necho https://github.com/example/demo/pull/7\n", { mode: 0o755 });
	const t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const who = await owner(t, context);
		const workspace = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			return (
				await makeWorkspace(
					things,
					Project,
					{
						workspace: await things.pi({}, ctx),
						name: "Demo",
						input: { folder: ids.folder(root), machine },
						by: { kind: "person", person: who.person },
					},
					ctx,
				)
			).workspace;
		}, context);
		await (await t.client(who, context)).root(async (ctx) => {
			const create = callAnswer("bash", { command: `${gh} pr create` });
			const provider = await testModelProvider(
				t,
				{ workspace, by: who, script: [create, create, "Finished."] },
				ctx,
			);
			const list = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "here" });
			const [defaults] = (await until(list.list, (v) => v.rows.length > 0, within("defaults", ctx))).rows;
			const edit = withTicks(
				await ctx.get(SessionDefaultsKind.contract, { workspace, thing: idOf(SessionDefaultsKind, defaults!)! }),
				"edit",
			)!;
			await edit.setFields({ model: { provider, model: ids.model("faux-1"), thinking: "off" } }, ctx);
			const session = sessionOf(
				(
					await (
						await ctx.get(Workspace, { workspace })
					).makeWorkspace!({ kind: SessionWorkspace.name, name: "Chat", input: {} }, ctx)
				).workspace,
			);
			const agents = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(agents.list, (v) => v.rows.length > 0, within("agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const conversation = (await until(agent.main, (v) => v !== null, within("main", ctx)))!;
			const talk = await ctx.get(AgentConversation, { session, conversation });
			await withTicks(talk, "send")!.submit({ parts: ["Create a PR"], whenBusy: "steer", requestId: "create" }, ctx);
			const read = withTicks(talk, "read")!;
			for (let i = 0; i < 150; i++) {
				const { items } = await read.entries({ limit: 40, order: "ascending" }, ctx);
				if (JSON.stringify(items).includes("Finished.")) break;
				if (i === 149) assert.fail("script did not finish");
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			const { rows } = await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx);
			assert.deepEqual(
				rows.map((r) => r.type),
				[Inspect.name],
			);
			assert.equal(rows[0]?.description, "Inspect example/demo #7");
		}, context);
	} finally {
		await t.close(context);
	}
});
