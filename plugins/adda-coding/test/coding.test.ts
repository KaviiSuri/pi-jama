import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../../adda/contract.ts";

type Root = Ctx<PiRoamPrincipal>;
it("a Coding session and a shared Adda log have separate transcripts and access", { timeout: 20000 }, async (t) => {
	const plugins = ["adda", "adda-coding"].map((name) => join(import.meta.dirname, "../..", name));
	let server = await testServer({ plugins }, context);
	t.after(() => server.close(context));
	const host = await owner(server, context);
	const run = async <T>(who: PagePerson, fn: (c: Root) => Promise<T>) =>
		(await server.client(who, context)).root(fn, context);
	const { session, workspace, thing } = await run(host, async (c) => {
		const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
		const session = sessionOf(
			(await pi.makeWorkspace!({ kind: SessionWorkspace.name, name: "Private work", input: {} }, c)).workspace,
		);
		const { workspace } = await pi.makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c);
		const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
		const row = (await until(list.list, (r) => r.rows.length === 1, within("one log", c))).rows[0]!;
		return { session, workspace, thing: idOf(Log, row)! };
	});
	const peer = await person(server, { name: "Ann", in: [workspace], role: "participant" }, context);
	const outsider = await person(server, { name: "Pat", in: [session], role: "participant" }, context);
	const marker = "PRIVATE-CODING-MARKER";
	const log = (c: Root) => c.get(Log.contract, { workspace, thing });
	const conversation = async (c: Root) => {
		const list = await c.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const row = (await until(list.list, (r) => r.rows.length > 0, within("session agent", c))).rows[0]!;
		const agent = await c.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row)! });
		const key = await until(agent.main, (k) => k !== null, within("main conversation", c));
		return c.get(AgentConversation, { session, conversation: key! });
	};
	const transcript = async (c: Root) =>
		JSON.stringify(await withTicks(await conversation(c), "read")!.entries({ limit: 50, order: "ascending" }, c));
	await run(host, async (c) => {
		await withTicks(await conversation(c), "send")!.submit(
			{ parts: [marker], whenBusy: "steer", to: "people", requestId: "note" },
			c,
		);
		assert.match(await transcript(c), /PRIVATE-CODING-MARKER/);
	});
	await run(peer, async (c) => {
		await assert.rejects(conversation(c));
		await withTicks(await log(c), "write")!.send({ request: "root", text: "Shared plan" }, c);
	});
	await run(outsider, async (c) => {
		assert.match(await transcript(c), /PRIVATE-CODING-MARKER/);
		await assert.rejects(log(c));
	});
	const answer = "Only this reply";
	await run(host, async (c) => {
		const held = withTicks(await log(c), "write")!;
		await held.reply({ root: 1, text: answer, request: "answer" }, c);
		assert.ok(!(await transcript(c)).includes(answer));
	});
	server = await server.restart(context);
	await run(peer, async (c) => {
		const ref = await log(c);
		const held = withTicks(ref, "read")!;
		const rows = await held.thread({ root: 1, before: 10 }, c);
		assert.deepEqual(
			rows.map((r) => r.text),
			[answer],
		);
		assert.ok(!JSON.stringify(rows).includes(marker));
		assert.deepEqual(
			(await held.older({ before: 5 }, c)).map((p) => p.text),
			["Shared plan"],
		);
		await assert.rejects(conversation(c));
		const writer = withTicks(ref, "write")!;
		await run(host, async (h) =>
			(await h.get(Workspace, { workspace })).unsetRole!({ party: { kind: "person", person: peer.person } }, h),
		);
		await until(ref.state, (s) => s.kind === "failed" || s.kind === "ended", within("revoked", c));
		await assert.rejects(async () => writer.reply({ root: 1, text: "Too late", request: "late" }, c));
		await assert.rejects(log(c));
	});
	await run(host, async (c) => {
		const rows = await withTicks(await log(c), "read")!.thread({ root: 1, before: 10 }, c);
		assert.deepEqual(
			rows.map((r) => r.text),
			[answer],
		);
	});
	await run(outsider, async (c) => assert.rejects(log(c)));
});
