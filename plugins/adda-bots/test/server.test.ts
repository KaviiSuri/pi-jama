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
import { continuationPrompt, privatePrompt, prompt, tag } from "../identity.ts";
import { Watch } from "../watch.ts";

it("restricted channel and DM answers, handoffs, watches and delivery recovery", { timeout: 50000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "adda-proof-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const repo = join(import.meta.dirname, "../../..");
	await cp(join(repo, "package.json"), join(dir, "package.json"));
	for (const plugin of ["bots", "memory", "adda", "adda-bots"])
		await cp(join(repo, "plugins", plugin), join(dir, "plugins", plugin), { recursive: true });
	// Inject transport faults in this disposable copy only, on either side of the real commit.
	const fault = join(dir, "publication-fault");
	// Advance the copied adapter clock on demand, not the provider or the whole Pi.
	const clock = join(dir, "advance");
	const adapter = join(dir, "plugins/adda-bots/server.ts");
	const original = await readFile(adapter, "utf8");
	await writeFile(
		adapter,
		`import {existsSync} from 'node:fs';
${original.replaceAll("Date.now()", `(Date.now()+(existsSync(${JSON.stringify(clock)})?301000:0))`)}`,
	);
	const core = join(dir, "plugins/adda/server.ts");
	const publish = "return history.reply(args, ctx);";
	const code = await readFile(core, "utf8");
	assert.equal(code.split(publish).length, 2, "one publication site after the room check");
	await writeFile(
		core,
		`import {existsSync,readFileSync,unlinkSync} from 'node:fs';\n` +
			code.replace(
				publish,
				`const file=${JSON.stringify(fault)};
 const mode=existsSync(file)?readFileSync(file,'utf8'):'';
 if(mode)unlinkSync(file);
 if(mode==='before')throw new Error('fixture: offline before commit');
 const id=await history.reply(args,ctx);
 if(mode==='after')throw new Error('fixture: lost publication acknowledgement');
 return id;`,
			),
	);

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
	const { bot, channel, thing, root, child, primary, stale, twin, other } = await client.root(async (c) => {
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
		const root = await log.send!(
			{
				text: "SCOPED_TOPIC",
				request: "topic",
				upload: { name: "PRIVATE_ATTACHMENT.txt", data: new TextEncoder().encode("PRIVATE_PAYLOAD") },
			},
			c,
		);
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
		await access.acknowledge(ticket, c);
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
		return { bot, channel, thing, root, child, primary, stale, twin, other };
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
			assert.ok(!input.includes(Buffer.from("PRIVATE_PAYLOAD").toString("base64")));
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

	const outsider = await person(server, { name: "Outside", in: [channel], role: "participant" }, context);
	const sponsor = await server.client(me, context);
	const member = await server.client(peer, context);
	const otherDM = await member.root(
		async (c) => (await c.get(Direct, {})).open({ scope: channel, peer: outsider.person }, c),
		context,
	);
	const { dm, dmLog, dmRoot, expired } = await sponsor.root(async (c) => {
		const messages = async (workspace: typeof channel) =>
			idOf(
				Log,
				(
					await until(
						(
							await c.get(ThingsList, { workspace, kind: Log.name, from: "here" })
						).list,
						(list) => list.rows.length > 0,
						c,
					)
				).rows[0]!,
			)!;
		const dm = await (await c.get(Direct, {})).open({ scope: channel, peer: peer.person }, c);
		const dmLog = await messages(dm);
		const log = await c.get(Log.contract, { workspace: dm, thing: dmLog });
		const dmRoot = await log.send!({ text: "DO_NOT_SHARE", request: "private-root" }, c);
		const another = await log.send!({ text: "SECOND_TOPIC", request: "side" }, c);
		const elsewhere = await log.reply!({ root: another, text: "CROSS_THREAD", request: "another" }, c);
		const reply = await member.root(
			async (h) =>
				(await h.get(Log.contract, { workspace: dm, thing: dmLog })).reply!(
					{ root: dmRoot, text: "SELECTED_REPLY", request: "selected" },
					h,
				),
			context,
		);
		const item = { reply, text: "SELECTED_REPLY" };
		const selection = { peer: peer.person, items: [item] };
		const scope = { name: "Echo", channel: dm, thing: dmLog, root: dmRoot, selection };
		const access = await c.get(Access, { bot });
		const foreign = await messages(otherDM);
		await member.root(
			async (h) =>
				(await h.get(Log.contract, { workspace: otherDM, thing: foreign })).send!(
					{ text: "OTHER_DM", request: "outside" },
					h,
				),
			context,
		);
		await assert.rejects(
			access.grant(
				{
					...scope,
					channel: otherDM,
					thing: foreign,
					root: 1,
					selection: { peer: peer.person, items: [{ reply: 0, text: "OTHER_DM" }] },
				},
				c,
			),
		);
		await assert.rejects(access.grant({ ...scope, thing }, c));
		await assert.rejects(access.grant({ ...scope, selection: { ...selection, peer: outsider.person } }, c));
		for (const items of [
			[],
			[item, item],
			[{ reply: elsewhere, text: "CROSS_THREAD" }],
			[{ reply, text: "changed" }],
		])
			await assert.rejects(access.grant({ ...scope, selection: { ...selection, items } }, c));
		const cancel = await access.grant(scope, c);
		await access.revoke(cancel, c);
		await assert.rejects(access.invoke(cancel, c));
		const home = await c.get(Workspace, { workspace: bot });
		const children = async () =>
			(await until(home.children, (v) => v.rows.length >= 2, c)).rows.map((r) => r.workspace).sort();
		const before = await children();
		assert.ok(before.includes(child) && before.includes(primary));
		const party = { kind: "person" as const, person: outsider.person };
		await home.setRole!({ party, role: "admin" }, c);
		const unsafe = await access.grant(scope, c);
		await assert.rejects(access.invoke(unsafe, c));
		await home.unsetRole!({ party }, c);
		assert.equal((await requests()).length, 4);
		const ticket = await access.grant(scope, c);
		await log.reply!({ root: dmRoot, text: "LATER", request: "later" }, c);
		await writeFile(fault, "before");
		await assert.rejects(access.invoke(ticket, c));
		assert.equal(await access.status(ticket, c), "post");
		const sameText = await log.reply!({ root: dmRoot, text: item.text, request: "different-row" }, c);
		const otherTicket = await access.grant(
			{ ...scope, selection: { ...selection, items: [{ ...item, reply: sameText }] } },
			c,
		);
		assert.equal(await access.status(otherTicket, c), "ready");
		await assert.rejects(access.retryPost(otherTicket, c));
		const id = await access.retryPost(ticket, c);
		assert.equal(await access.invoke(ticket, c), id);
		const thread = await member.root(
			async (h) =>
				(await h.get(Log.contract, { workspace: dm, thing: dmLog })).thread!({ root: dmRoot, before: 100 }, h),
			context,
		);
		assert.ok(thread.some((r) => r.id === id && "bot" in r && r.text === "Restricted answer"));
		await assert.rejects(
			access.grant({ ...scope, selection: { ...selection, items: [{ reply: id, text: "Restricted answer" }] } }, c),
		);
		await access.acknowledge(ticket, c);
		const second = { ...selection, items: [{ reply: 0, text: "DO_NOT_SHARE" }] };
		await access.invoke(await access.grant({ ...scope, selection: second }, c), c);
		const seen = await requests();
		assert.equal(seen.length, 6);
		for (const [index, chosen] of [selection, second].entries()) {
			const input = seen[4 + index]!;
			assert.doesNotMatch(input, /PRIVATE_|LATER|CROSS_THREAD|codemode|tools/);
			const { messages } = JSON.parse(input);
			assert.equal(messages.length, 1);
			assert.deepEqual(
				messages[0].content.map((v: { text: string }) => v.text),
				['<sender kind="plugin" plugin="kavii.adda-bots" name="Adda"/>', privatePrompt("Echo", chosen)],
			);
		}
		assert.deepEqual(await children(), before);
		// Even an identical replacement is no longer the DM selection reviewed above.
		await log.edit!({ kind: "reply", id: sameText, revision: 0, text: item.text }, c);
		await assert.rejects(access.invoke(otherTicket, c));
		assert.equal((await requests()).length, 6);
		const expired = await access.grant(scope, c);
		const racing = await access.grant(scope, c);
		const revoked = await access.grant(scope, c);
		const place = await c.get(Workspace, { workspace: dm });
		const participant = { kind: "person" as const, person: peer.person };
		// Revoke peer access after dispatch. There must be no third publication.
		await writeFile(gate, "");
		const pending = assert.rejects(access.invoke(racing, c));
		try {
			const end = Date.now() + 4500;
			while ((await requests()).length < 7 && Date.now() < end) await wait(15);
			assert.equal((await requests()).length, 7);
			await place.unsetRole!({ party: participant }, c);
		} finally {
			await rm(gate);
		}
		await pending;
		assert.deepEqual(await children(), before);
		await assert.rejects(access.invoke(revoked, c));
		await place.setRole!({ party: participant, role: "participant" }, c);
		await assert.rejects(access.invoke(revoked, c));
		return { dm, dmLog, dmRoot, expired };
	}, context);
	server = await server.restart(context);
	await (await server.client(me, context)).root(async (c) => {
		await assert.rejects((await c.get(Access, { bot })).invoke(expired, c));
		const replies = await (await c.get(Log.contract, { workspace: dm, thing: dmLog })).thread!(
			{ root: dmRoot, before: 100 },
			c,
		);
		assert.equal(replies.filter((r) => "bot" in r).length, 2);
		assert.equal((await requests()).length, 7);
	}, context);
	// A channel continuation cannot trust the previous child: it now contains RESTART_PROBE.
	await (await server.client(me, context)).root(async (c) => {
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const load = () => log.thread!({ root, before: 100 }, c);
		const [first, human] = await load();
		assert.ok(first && "bot" in first && human && "person" in human);
		const access = await c.get(Access, { bot });
		const second = await c.get(Access, { bot: twin });
		await (await c.get(Workspace, { workspace: twin })).setName!({ name: "Echo" }, c);
		const scope = { channel, thing, root, name: "Echo" };
		const follow = {
			kind: "follow" as const,
			original: "SCOPED_TOPIC",
			reply: first.id,
			name: first.name,
			text: first.text,
			question: { reply: human.id, text: human.text },
		};
		const handoff = {
			kind: "handoff" as const,
			original: follow.original,
			reply: first.id,
			name: first.name,
			text: first.text,
		};
		await assert.rejects(access.grant({ ...scope, continuation: handoff }, c));
		await assert.rejects(second.grant({ ...scope, continuation: follow }, c));
		await assert.rejects(
			access.grant({ ...scope, channel: dm, thing: dmLog, root: dmRoot, continuation: follow }, c),
		);
		await assert.rejects(
			access.grant({ ...scope, root: other, continuation: { ...follow, original: "@Echo PRIVATE_OTHER" } }, c),
		);
		for (const continuation of [
			{ ...follow, text: "forged" },
			{ ...follow, name: "Echo" },
			{ ...follow, original: "wrong" },
			{ ...follow, reply: human.id, name: human.name, text: human.text },
			{ ...follow, question: { reply: first.id, text: first.text } },
		])
			await assert.rejects(access.grant({ ...scope, continuation }, c));
		const paused = await second.grant({ ...scope, continuation: handoff }, c);
		const profile = await c.get(BotProfile, { workspace: bot });
		await profile.update!({ paused: true }, c);
		await assert.rejects(second.invoke(paused, c));
		await profile.update!({ paused: false }, c);
		assert.equal((await requests()).length, 7);
		const ticket = await access.grant({ ...scope, continuation: follow }, c);
		const id = await access.invoke(ticket, c);
		assert.equal(await access.invoke(ticket, c), id);
		const transferred = await second.invoke(await second.grant({ ...scope, continuation: handoff }, c), c);
		const [, , again, to] = await load();
		assert.ok(again && "bot" in again && to && "bot" in to);
		assert.equal(to.id, transferred);
		assert.notEqual(to.name, first.name);
		assert.deepEqual(again.origin, {
			kind: "follow",
			name: first.name,
			reply: first.id,
			question: human.id,
			handedOff: false,
		});
		assert.deepEqual(to.origin, { kind: "handoff", name: first.name, reply: first.id, handedOff: true });
		const next = { ...handoff, name: to.name, text: to.text, reply: to.id };
		await assert.rejects(access.grant({ ...scope, continuation: next }, c));
		const resume = { ...next, kind: "follow" as const };
		await second.invoke(await second.grant({ ...scope, continuation: resume }, c), c);
		const last = (await load()).at(-1);
		assert.ok(last && "bot" in last && last.origin?.handedOff);
		await assert.rejects(access.grant({ ...scope, continuation: { ...next, reply: last.id } }, c));
		const inputs = (await requests()).slice(7);
		assert.equal(inputs.length, 3);
		for (const [i, part] of [follow, handoff, resume].entries()) {
			const request = inputs[i]!;
			assert.doesNotMatch(request, /PRIVATE_|RESTART_PROBE|SELECTED_REPLY|codemode|tools/);
			const { messages } = JSON.parse(request);
			assert.equal(messages.length, 1);
			assert.equal(messages[0].content[1].text, continuationPrompt("Echo", part));
		}
	}, context);
	const location = { bot, channel, thing, root };
	const state = await (await server.client(me, context)).root(async (c) => {
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const [source, early] = await log.thread!({ root, before: 100 }, c);
		assert.ok(source && early);
		const continuation = {
			kind: "follow" as const,
			reply: source.id,
			name: source.name,
			text: source.text,
			original: "SCOPED_TOPIC",
		};
		const start = { name: "Echo", continuation };
		const watch = await c.get(Watch, location);
		await assert.rejects((await c.get(Watch, { ...location, bot: twin })).start(start, c));
		await assert.rejects((await c.get(Watch, { bot, channel: dm, thing: dmLog, root: dmRoot })).start(start, c));
		await watch.start(start, c);
		const [marker] = await until(watch.current, (r) => r.length === 1, c);
		assert.ok(marker);
		assert.equal(marker.after, 5);
		const id = await log.reply!({ root, text: "WATCH_QUESTION", request: "watch" }, c);
		await watch.start(start, c);
		assert.deepEqual(watch.current.value, [marker]);
		assert.deepEqual((await c.get(Watch, { ...location, root: other })).current.value, []);
		assert.equal((await requests()).length, 10);
		return { marker, start, id, early };
	}, context);
	server = await server.restart(context);
	await (await server.client(peer, context)).root(async (c) => {
		await assert.rejects(c.get(Watch, location));
	}, context);
	await (await server.client(me, context)).root(async (c) => {
		const { marker, start, id, early } = state;
		const watch = await c.get(Watch, location);
		assert.deepEqual(await until(watch.current, (v) => v.length === 1, c), [marker]);
		const access = await c.get(Access, { bot });
		const scope = { channel, thing, root, ...start };
		await assert.rejects(access.grant(scope, c));
		const watched = { ...scope, watch: marker.generation };
		await assert.rejects(
			access.grant(
				{ ...watched, continuation: { ...start.continuation, question: { reply: early.id, text: early.text } } },
				c,
			),
		);
		const continuation = { ...start.continuation, question: { reply: id, text: "WATCH_QUESTION" } };
		const request = { ...watched, continuation };
		const ticket = await access.grant(request, c);
		await access.invoke(ticket, c);
		const seen = await requests();
		assert.equal(seen.length, 11);
		assert.equal(JSON.parse(seen[10]!).messages[0].content[1].text, continuationPrompt("Echo", continuation));
		const stale = await access.grant(request, c);
		const profile = await c.get(BotProfile, { workspace: bot });
		await profile.update!({ paused: true }, c);
		await watch.stop({ generation: marker.generation }, c);
		await profile.update!({ paused: false }, c);
		await watch.start(start, c);
		const [again] = await until(watch.current, (v) => !!v[0] && v[0].generation !== marker.generation, c);
		assert.ok(again && again.after === 7);
		await assert.rejects(access.invoke(stale, c));
		await assert.rejects(access.grant(request, c));
		await assert.rejects(watch.stop({ generation: marker.generation }, c));
		// Stop while a watched follow-up is at the provider. Nothing can recall the
		// request, but its late answer must not publish.
		const race = await access.grant({ ...scope, watch: again.generation }, c);
		await writeFile(gate, "");
		const pending = assert.rejects(access.invoke(race, c));
		try {
			const end = Date.now() + 4500;
			while ((await requests()).length < 12 && Date.now() < end) await wait(15);
			assert.equal((await requests()).length, 12);
			await watch.stop({ generation: again.generation }, c);
		} finally {
			await rm(gate);
		}
		await pending;
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const rows = await log.thread!({ root, before: 100 }, c);
		assert.equal(rows.length, 7);
		assert.ok(rows.some((r) => "bot" in r && r.origin?.kind === "handoff"));
		const reviewed = await access.grant({ ...scope, continuation }, c);
		await log.edit!({ kind: "reply", id, revision: 0, text: "WATCH_QUESTION" }, c);
		await assert.rejects(access.invoke(reviewed, c));
		await assert.rejects(access.grant({ ...scope, continuation }, c));
		assert.equal((await requests()).length, 12);
	}, context);
	// Exercise posting recovery with an actual provider result, not a synthetic receipt.
	const failed = await (await server.client(me, context)).root(async (c) => {
		const access = await c.get(Access, { bot });
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const fresh = async (request: string) => ({
			channel,
			thing,
			name: "Echo",
			root: await log.send!({ request, text: "RECOVERY" }, c),
		});
		const scope = await fresh("recover");
		const ticket = await access.grant(scope, c);
		const count = (await requests()).length;
		await writeFile(fault, "before");
		await assert.rejects(access.invoke(ticket, c));
		assert.equal(await access.status(ticket, c), "post");
		assert.equal((await requests()).length, count + 1);
		await assert.rejects(access.invoke(ticket, c));
		await assert.rejects(access.resend(ticket, c));
		const reopened = await access.grant(scope, c);
		assert.deepEqual(reopened, ticket);
		const outcomes = await Promise.allSettled([access.retryPost(ticket, c), access.retryPost(reopened, c)]);
		assert.ok(outcomes.some((v) => v.status === "fulfilled"));
		const id = await access.acknowledge(ticket, c);
		assert.equal(await access.retryPost(ticket, c), id);
		assert.deepEqual(
			(await log.thread!({ root: scope.root, before: 1000 }, c)).map((r) => r.id),
			[id],
		);
		assert.equal((await requests()).length, count + 1);
		const revoked = await access.grant(await fresh("discard"), c);
		await writeFile(fault, "before");
		await assert.rejects(access.invoke(revoked, c));
		assert.equal(await access.status(revoked, c), "post");
		await access.revoke(revoked, c);
		await assert.rejects(access.retryPost(revoked, c));
		const elapsedScope = await fresh("elapsed");
		const elapsed = await access.grant(elapsedScope, c);
		await writeFile(fault, "before");
		await assert.rejects(access.invoke(elapsed, c));
		assert.equal(await access.status(elapsed, c), "post");
		await writeFile(clock, "");
		try {
			await assert.rejects(access.retryPost(elapsed, c));
		} finally {
			await rm(clock);
		}
		await assert.rejects(access.retryPost(elapsed, c));
		const renewed = await access.grant(elapsedScope, c);
		assert.equal(await access.status(renewed, c), "again");
		await assert.rejects(access.retryPost(renewed, c));
		const lost = await fresh("lost");
		const sent = await access.grant(lost, c);
		await writeFile(fault, "after");
		await assert.rejects(access.invoke(sent, c));
		// Do not query or acknowledge the successful commit until after restart.
		const waiting = await fresh("waiting");
		const missing = await access.grant(waiting, c);
		await writeFile(fault, "before");
		await assert.rejects(access.invoke(missing, c));
		assert.equal(await access.status(missing, c), "post");
		const wrong = await (await c.get(Access, { bot: twin })).grant(lost, c);
		assert.equal(await (await c.get(Access, { bot: twin })).status(wrong, c), "ready");
		assert.equal((await requests()).length, count + 5);
		return { lost, sent, waiting, missing, count: count + 5 };
	}, context);
	server = await server.restart(context);
	await (await server.client(me, context)).root(async (c) => {
		const access = await c.get(Access, { bot });
		const log = await c.get(Log.contract, { workspace: channel, thing });
		const { sent, lost, waiting, missing, count } = failed;
		await assert.rejects(access.retryPost(sent, c));
		await assert.rejects(access.resend(missing, c));
		const confirmed = await access.grant(lost, c);
		assert.equal(await access.status(confirmed, c), "posted");
		const id = await access.acknowledge(confirmed, c);
		assert.deepEqual(
			(await log.thread!({ root: lost.root, before: 1000 }, c)).map((r) => r.id),
			[id],
		);
		const retry = await access.grant(waiting, c);
		assert.equal(await access.status(retry, c), "again");
		await assert.rejects(access.invoke(retry, c));
		await assert.rejects(access.retryPost(retry, c));
		assert.equal((await requests()).length, count);
		const next = await access.resend(retry, c);
		assert.equal(await access.resend(retry, c), next);
		assert.deepEqual(
			(await log.thread!({ root: waiting.root, before: 1000 }, c)).map((r) => r.id),
			[next],
		);
		assert.equal((await requests()).length, count + 1);

		// Change a reviewed post between dispatch and the real provider's answer.
		const post = await log.send!({ request: "race-edit", text: "REVIEWED" }, c);
		const scope = { channel, thing, root: post, name: "Echo" };
		const ticket = await access.grant(scope, c);
		const target = { kind: "post" as const, id: post };
		const current = async () => (await log.older!({ before: post + 1 }, c)).at(-1)!.revision!;
		await writeFile(gate, "");
		const pending = assert.rejects(access.invoke(ticket, c));
		try {
			const end = Date.now() + 4500;
			while ((await requests()).length < count + 2 && Date.now() < end) await wait(15);
			assert.equal((await requests()).length, count + 2);
			await log.edit!({ ...target, revision: 0, text: "NOT REVIEWED" }, c);
			await log.edit!({ ...target, revision: await current(), text: "REVIEWED" }, c);
		} finally {
			await rm(gate);
		}
		await pending;
		await assert.rejects(access.grant(scope, c));
		const fresh = await access.grant({ ...scope, revision: await current() }, c);
		assert.equal(await access.status(fresh, c), "ready");
		await writeFile(fault, "before");
		await assert.rejects(access.invoke(fresh, c));
		assert.equal(await access.status(fresh, c), "post");
		await log.edit!({ ...target, revision: await current() }, c);
		await assert.rejects(access.retryPost(fresh, c));
		const deleted = { ...scope, revision: await current() };
		await assert.rejects(access.grant(deleted, c));
		assert.equal((await requests()).length, count + 3);
		assert.deepEqual(await log.thread!({ root: post, before: 1000 }, c), []);
	}, context);
});
