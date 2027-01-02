import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	sessionOf,
	ThingsList,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionControl, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, person, TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../../adda/contract.ts";
import { Direct } from "../../adda/dm.ts";
import { Bot, BotProfile } from "../../bots/contract.ts";
import { OwnMemory } from "../../memory/own.ts";
import { Access, bridge, Restrict } from "../contract.ts";
import { prompt, tag } from "../identity.ts";

it("one restricted channel answer", { timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "adda-proof-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const repo = join(import.meta.dirname, "../../..");
	await cp(join(repo, "package.json"), join(dir, "package.json"));
	for (const plugin of ["bots", "memory", "adda", "adda-bots"])
		await cp(join(repo, "plugins", plugin), join(dir, "plugins", plugin), { recursive: true });
	// Instrument a disposable copy of Pi's scripted provider at streamSimple, not the harness.
	const faux = join(dir, "plugins/faux");
	await cp(TEST_MODEL_PROVIDER, faux, { recursive: true });
	for (const path of ["plugin.json", "contract.ts"])
		await writeFile(
			join(faux, path),
			(await readFile(join(faux, path), "utf8"))
				.replace('"title":', '"version":"1.0.0","requires":["pi.providers","pi.harness"],"title":')
				.replaceAll("pi.test-model-provider", "fixture.capture"),
		);
	const file = join(faux, "worker.ts"),
		capture = join(dir, "capture");
	const gate = join(dir, "hold");
	const worker = (await readFile(file, "utf8")).replace(
		"const script =",
		`
 appendFileSync(${JSON.stringify(capture)}, JSON.stringify(context)+'\\n');
 // Hold the worker between dispatch and answer for the revoke race.
 const end=Date.now()+5000;
 while(existsSync(${JSON.stringify(gate)}) && Date.now()<end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
 const script =`,
	);
	await writeFile(file, `import {appendFileSync,existsSync} from 'node:fs';\n${worker}`);
	const requests = async () => (await readFile(capture, "utf8")).trim().split("\n");
	let server = await testServer({ plugins: [dir] }, context);
	t.after(() => server.close(context));
	const pi = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), context);
	const me = await owner(server, context);

	const client = await server.client(me, context);
	const { bot, channel, thing, root, child, primary, stale } = await client.root(async (c) => {
		const home = await c.get(Workspace, { workspace: pi });
		const { thing: provider } = await home.makeThing!(
			{
				kind: "fixture.capture.faux" as import("@earendil-works/pi-roam/v1").KindName,
				name: "Scripted",
				input: { script: ["Restricted answer"] },
			},
			c,
		);
		const [row] = (
			await until(
				(
					await c.get(ThingsList, { workspace: pi, kind: SessionDefaultsKind.name, from: "here" })
				).list,
				(l) => !!l.rows.length,
				c,
			)
		).rows;
		const defaults = await c.get(SessionDefaultsKind.contract, {
			workspace: pi,
			thing: idOf(SessionDefaultsKind, row!)!,
		});
		await defaults.setFields!(
			{
				model: {
					provider: provider as import("@earendil-works/pi-roam/v1/providers").ProviderId,
					model: ids.model("faux-1"),
					thinking: "off",
				},
				shared: false,
			},
			c,
		);
		const page = await c.get(OwnMemory, {});
		assert.equal((await page.add({ file: "About me.md", head: "## Notes", text: "PRIVATE_MEMORY" }, c)).kind, "done");
		const { workspace: bot } = await home.makeWorkspace!(
			{
				kind: Bot.name,
				name: "Echo",
				input: { job: "PRIVATE_JOB", appearance: { shape: "round", color: "blue", face: "happy" } },
			},
			c,
		);
		const profile = await c.get(BotProfile, { workspace: bot });
		const primary = (await profile.openChat!({}, c)).session!;
		await writeFile(join(server.home, "Bots", "Echo", "AGENTS.md"), "PRIVATE_FILE");
		await server.host.root(async (s) => {
			await (await s.get(Secrets, {})).put(
				{ thing: provider, value: new TextEncoder().encode("PRIVATE_CREDENTIAL") },
				s,
			);
		}, context);
		const { workspace: channel } = await home.makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c);
		const [logRow] = (
			await until(
				(
					await c.get(ThingsList, { workspace: channel, kind: Log.name, from: "here" })
				).list,
				(l) => !!l.rows.length,
				c,
			)
		).rows;
		const thing = idOf(Log, logRow!)!;
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const root = await log.send!({ text: "SCOPED_TOPIC", request: "topic" }, c);
		const other = await log.send!({ text: "@Echo PRIVATE_OTHER", request: "other" }, c);
		await log.reply!({ root: other, request: "plain", text: "@Echo PRIVATE_REPLY" }, c);
		const access = await c.get(Access, { bot });
		const scope = { channel, thing, root, name: "Echo" };
		const { workspace: twin } = await home.makeWorkspace!(
			{
				kind: Bot.name,
				name: "Echo",
				input: { job: "PRIVATE_TWIN", appearance: { shape: "round", color: "pink", face: "happy" } },
			},
			c,
		);
		const hint = await tag(thing, root, bot);
		assert.notEqual(hint, await tag(thing, root, twin));
		assert.notEqual(hint, await tag(thing, other, bot));
		const twinAccess = await c.get(Access, { bot: twin });
		const beforeRename = await twinAccess.grant(scope, c);
		await (await c.get(Workspace, { workspace: twin })).setName!({ name: "Changed" }, c);
		await assert.rejects(twinAccess.invoke(beforeRename, c));
		await assert.rejects(access.grant({ ...scope, name: "Impostor" }, c));
		await assert.rejects(access.invoke({ grant: "missing" }, c));
		await assert.rejects(access.grant({ ...scope, root: 999 }, c));
		await assert.rejects(access.grant({ ...scope, channel: pi }, c));
		const revoked = await access.grant(scope, c);
		await access.revoke(revoked, c);
		await assert.rejects(access.invoke(revoked, c));
		await log.follow!({ root, active: true }, c);
		const ticket = await access.grant(scope, c);
		await assert.rejects((await c.get(Access, { bot: pi })).invoke(ticket, c));
		await assert.rejects(twinAccess.invoke(ticket, c));
		// Neither typed @Echo nor an invitation or a revoked grant starts a model request.
		await assert.rejects(readFile(capture), { code: "ENOENT" });
		const id = await access.invoke(ticket, c);
		// The sponsoring owner follows this thread. Treating them as author loses this notice.
		assert.deepEqual(await until(log.unread!, (r) => !!r.length, c), [{ root, reply: id, mention: false }]);
		const replies = await log.thread!({ root, before: Number.MAX_SAFE_INTEGER }, c);
		assert.equal(replies[0]?.id, id);
		assert.equal(replies.length, 1);
		assert.deepEqual(replies[0], {
			id,
			root,
			name: `Echo · ${await tag(thing, root, bot)}`,
			bot: true,
			text: "Restricted answer",
			position: 1,
			at: replies[0]!.at,
		});
		assert.equal(await access.invoke(ticket, c), id);
		await access.revoke(ticket, c);
		await assert.rejects(access.invoke(ticket, c));
		assert.equal((await profile.primary!({}, c)).session, primary);
		const children = (await c.get(Workspace, { workspace: bot })).children;
		const child = (await until(children, (v) => v.rows.length === 2, c)).rows.find(
			(r) => r.workspace !== primary,
		)!.workspace;
		await assert.rejects(c.get(Restrict, { session: sessionOf(child) }));
		const stale = await access.grant(scope, c);
		const racing = await access.grant(scope, c);
		await writeFile(gate, "");
		const pending = assert.rejects(access.invoke(racing, c));
		try {
			const end = Date.now() + 4500;
			while ((await requests()).length < 2 && Date.now() < end) await wait(15);
			assert.equal((await requests()).length, 2);
			await access.revoke(racing, c);
		} finally {
			await rm(gate);
		}
		await pending;
		assert.equal((await log.thread!({ root, before: 100 }, c)).length, 1);
		return { bot, channel, thing, root, child, primary, stale };
	}, context);
	const peer = await person(server, { name: "Echo", in: [channel], role: "participant" }, context);
	await (await server.client(peer, context)).root(async (c) => {
		await assert.rejects(c.get(Access, { bot }));
		await assert.rejects(c.get(Workspace, { workspace: child }));
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const [publicReply] = await log.thread!({ root, before: 100 }, c);
		assert.ok(publicReply && "bot" in publicReply && publicReply.bot === true);
		assert.equal(publicReply.name, `${peer.name} · ${await tag(thing, root, bot)}`);
		assert.ok(!JSON.stringify(publicReply).includes(bot) && !("person" in publicReply));
		await log.react!({ kind: "reply", id: publicReply.id, emoji: "👍", active: true }, c);
		await log.reply!({ root, request: "person", text: "Human answer" }, c);
	}, context);
	await client.root(async (c) => {
		const dm = await (await c.get(Direct, {})).open({ scope: channel, peer: peer.person }, c);
		const rows = (
			await until(
				(
					await c.get(ThingsList, { workspace: dm, kind: Log.name, from: "here" })
				).list,
				(v) => !!v.rows.length,
				c,
			)
		).rows;
		const privateLog = idOf(Log, rows[0]!)!;
		const dmRoot = await (await c.get(Log.contract, { workspace: dm, thing: privateLog })).send!(
			{ text: "PRIVATE_DM", request: "dm" },
			c,
		);
		await assert.rejects(
			(await c.get(Access, { bot })).grant({ name: "Echo", channel: dm, thing: privateLog, root: dmRoot }, c),
		);
	}, context);
	server = await server.restart(context);
	await (await server.client(me, context)).root(async (c) => {
		const access = await c.get(Access, { bot });
		await assert.rejects(access.invoke(stale, c));
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const thread = await log.thread!({ root, before: 100 }, c);
		assert.equal(thread.length, 2);
		assert.ok("bot" in thread[0]! && "person" in thread[1]! && thread[1].person === peer.person);
		assert.deepEqual(
			await log.reactions!({ targets: thread.map((r) => ({ kind: "reply" as const, id: r.id })) }, c),
			[{ kind: "reply", id: thread[0]!.id, emoji: "👍", active: false, count: 1 }],
		);
		const seen = await requests();
		assert.equal(seen.length, 2);
		for (const input of seen) {
			assert.doesNotMatch(input, /PRIVATE_|codemode|tools/);
			const request = JSON.parse(input);
			assert.deepEqual(Object.keys(request), ["messages"]);
			assert.equal(request.messages.length, 1);
			assert.equal(request.messages[0].content[1].text, prompt("Echo", "SCOPED_TOPIC"));
		}
	}, context);
	// Independent server probes on restart: the persisted child stays restricted,
	// but the bot's ordinary chat still has its job, memory and tools.
	await server.host.root(async (c) => {
		for (const workspace of [child, primary]) {
			const control = await c.get(SessionControl, { session: sessionOf(workspace) });
			await control.send(
				{
					requestId: "probe",
					text: "RESTART_PROBE",
					author: { kind: "plugin", plugin: bridge.name, name: "Test" },
				},
				c,
			);
			while ((await control.answer({ entries: 10 }, c)).state !== "idle") await wait(30);
		}
		const seen = await requests();
		assert.equal(seen.length, 4);
		assert.match(seen[2]!, /RESTART_PROBE/);
		assert.doesNotMatch(seen[2]!, /PRIVATE_|codemode|tools/);
		for (const marker of ["PRIVATE_JOB", "PRIVATE_MEMORY", "PRIVATE_FILE", "codemode"])
			assert.ok(seen[3]!.includes(marker), marker);
	}, context);
});
