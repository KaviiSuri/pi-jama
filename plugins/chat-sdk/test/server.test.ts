import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import { it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	Request,
	RequestInbox,
	sessionOf,
	ThingsList,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { AgentConversation, AgentKind, SessionControl, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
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
import { Bot, BotProfile } from "../../bots/contract.ts";
import { QuestionOrigin } from "../../inbox/own.ts";
import { Attachment } from "../attachment.ts";
import { Manage } from "../contract.ts";
import { failed, unsupported, voiceNotice } from "../media.ts";
import { Store } from "../store.ts";
import { Trace } from "../trace.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const bots = fileURLToPath(new URL("../../bots", import.meta.url));
const token = "4000:offline_fixture_not_a_credential";
function update(id: number, text: string, user = 22, type = "private") {
	return {
		update_id: id,
		message: {
			message_id: id,
			date: 1710000000,
			chat: { id: user, type },
			from: { id: user, is_bot: false, first_name: "Owner" },
			text,
		},
	};
}
it(
	"pairs explicitly, isolates Telegram from primary and unrelated Pi turns, resumes after restart",
	{ timeout: 60000 },
	async (t) => {
		const cards: { text: string; reply_markup: { inline_keyboard: { callback_data: string }[][] } }[] = [];
		const closed: number[] = [];
		const confirmations: string[] = [];
		let gate: ReturnType<typeof Promise.withResolvers<void>> | undefined;
		const downloads: string[] = [];
		const file = (id: number, fields: object, user = 22) => {
			const u = update(id, "", user);
			Object.assign(u.message, fields);
			return u;
		};
		const inbox: { update_id: number }[] = [update(1, "hello"), update(2, "/start", 23, "group")];
		const otherToken = "5000:another_mock_offline_only";
		const second: typeof inbox = [];
		inbox.unshift({ ...file(1, { document: { file_id: "before" } }), update_id: 0 });
		const elsewhere: string[] = [];
		let failPost = false;
		const posts: { text: string; chat_id: string; reply_parameters: { message_id: number } }[] = [];
		let typing = 0;
		let holdFirst = true;
		t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
			if (input.startsWith(`https://api.telegram.org/file/bot${token}/`)) {
				const name = input.split("/").at(-1);
				if (name === "missing") return new Response(null, { status: 404 });
				if (name === "photo")
					return new Response(
						Buffer.from(
							"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvNYAAAAABJRU5ErkJggg==",
							"base64",
						),
					);
				return new Response(name === "voice" ? "OggS\0fixture" : "document contents");
			}
			const other = input.startsWith(`https://api.telegram.org/bot${otherToken}/`);
			const prefix = `https://api.telegram.org/bot${other ? otherToken : token}/`;
			if (!String(input).startsWith(prefix)) throw new Error("Unexpected network request");
			const body = JSON.parse(String(options.body));
			let result: unknown;
			switch (input.slice(prefix.length)) {
				case "getFile":
					downloads.push(body.file_id);
					result = { file_path: `files/${body.file_id}` };
					break;
				case "getMe":
					result = { id: other ? 5000 : 4000, is_bot: true, username: "testbot", first_name: "Test" };
					break;
				case "getUpdates":
					await wait(40, undefined, { signal: options.signal ?? undefined });
					result = (other ? second : inbox).filter((u) => u.update_id >= body.offset).slice(0, 1);
					break;
				case "sendChatAction":
					typing++;
					if (holdFirst) await wait(12000, undefined, { signal: options.signal ?? undefined });
					result = true;
					break;
				case "editMessageText":
					closed.push(body.message_id);
					result = true;
					break;
				case "answerCallbackQuery":
					confirmations.push(body.text);
					if (gate) await gate.promise;
					result = true;
					break;
				case "sendMessage":
					if (body.protect_content) {
						cards.push(body);
						result = { message_id: 100 + cards.length };
						break;
					}
					if (other) elsewhere.push(body.text);
					else posts.push(body);
					if (failPost) throw new Error("delivery uncertain");
					result = {
						...update(99, body.text).message,
						from: { id: other ? 5000 : 4000, is_bot: true, first_name: "Bot" },
					};
					break;
				default:
					throw new Error("Unexpected method");
			}
			return Response.json({ ok: true, result });
		});
		// Chord builds imports against the package root, not a lone symlink to plugins/chat-sdk.
		// Load only these plugins, with the production packages from this checkout's lockfile.
		const sharedRoot = await mkdtemp(join(tmpdir(), "pi-test-root-"));
		t.after(() => rm(sharedRoot, { recursive: true, force: true }));
		await cp(join(root, "../../package.json"), join(sharedRoot, "package.json"));
		const sdk = join(sharedRoot, "plugins/chat-sdk");
		await cp(root, sdk, { recursive: true, filter: (path) => basename(path) !== "node_modules" });
		await cp(join(root, "../inbox"), join(sharedRoot, "plugins/inbox"), { recursive: true });
		await cp(bots, join(sharedRoot, "plugins/bots"), { recursive: true });
		const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
		for (const [path, pkg] of Object.entries<{ dev?: boolean }>(lock.packages))
			if (path && !pkg.dev && !path.includes("/node_modules/"))
				await cp(join(root, path), join(sdk, path), { recursive: true });
		let server = await testServer({ plugins: [sharedRoot, TEST_MODEL_PROVIDER] }, context);
		t.after(() => server.close(context));
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const me = await owner(server, context);
		const child = await testModelProvider(
			server,
			{
				workspace: pi,
				by: me,
				name: "Child",
				script: [
					callAnswer("codemode", {
						code: `return await tools.kavii__inbox__tools__ask({question:"Child question?",options:["Nested answer","Skip"],recommended:0})`,
					}),
					"Child waiting.",
					"Child result.",
				],
			},
			context,
		);
		const provider = await testModelProvider(
			server,
			{
				workspace: pi,
				by: me,
				script: [
					"First reply",
					"Pi only",
					"Third reply",
					"Document",
					"Photo",
					"Voice",
					callAnswer("codemode", {
						code: `return await tools.kavii__inbox__tools__ask({question:"Local only?"})`,
					}),
					"Local question sent.",
					callAnswer("codemode", {
						code: `return await tools.kavii__inbox__tools__ask({question:"Before opt-in?"})`,
					}),
					"Awaiting in Pi.",
					callAnswer("codemode", {
						code: `for(const question of ["Which color?","Which shade?","What is your password?","Which paint?"])await tools.kavii__inbox__tools__ask({question, options:["Red","Blue"],recommended:0,more:"private details"});`,
					}),
					callAnswer("codemode", {
						code: `return await tools.pi__subagents__tools__spawn({name:"helper",task:"Ask for input",model:{provider:"${child}",model:"faux-1",thinking:"off"},wait:true})`,
					}),
					"Waiting.",
					"Final parent reply.",
					callAnswer("codemode", {
						code: `for(const question of ["Private A?","Private B?"])await tools.kavii__inbox__tools__ask({question});`,
					}),
					"Private turn.",
					"Done.",
				],
			},
			context,
		);
		const { workspace, thing, session } = await (await server.client(me, context)).root(async (ctx) => {
			const home = await ctx.get(Workspace, { workspace: pi });
			const list = await ctx.get(ThingsList, { workspace: pi, kind: SessionDefaultsKind.name, from: "here" });
			const [row] = (await until(list.list, (l) => !!l.rows.length, ctx)).rows;
			const defaults = await ctx.get(SessionDefaultsKind.contract, {
				workspace: pi,
				thing: idOf(SessionDefaultsKind, row!)!,
			});
			await defaults.setFields!(
				{ model: { provider, model: ids.model("faux-1"), thinking: "off" }, shared: false },
				ctx,
			);
			const { workspace } = await home.makeWorkspace!(
				{
					kind: Bot.name,
					name: "Echo",
					input: { job: "Answer", appearance: { shape: "round", color: "blue", face: "happy" } },
				},
				ctx,
			);
			const place = await ctx.get(Workspace, { workspace });
			const remote = await ctx.get(Manage, { workspace });
			const concurrent = await Promise.allSettled([remote.connect({ token }, ctx), remote.connect({ token }, ctx)]);
			assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
			const [pair] = await until(remote.connections, (rows) => rows.length > 0, within("paired", ctx));
			assert.ok(pair);
			assert.ok(!JSON.stringify(pair).includes(token));
			inbox.push(update(3, `/start ${pair.code}`, 22, "group"), update(4, `/start ${pair.code}`));
			const [request] = await until(
				remote.connections,
				(r) => r[0]?.mode === "approve" || r[0]?.mode === "error",
				within("approval", ctx),
			);
			assert.equal(request?.mode, "approve");
			assert.equal(request.user, "22");
			assert.equal((await until(place.children, () => true, ctx)).rows.length, 0);
			const { thing, version } = request;
			await remote.change({ thing, version, action: "approve" }, ctx);
			await assert.rejects(remote.change({ thing, version, action: "approve" }, ctx));
			inbox.push(
				update(5, "not owner", 33),
				update(6, "group", 22, "group"),
				update(7, "question"),
				update(7, "duplicate"),
			);
			// Cancel while the first native submission is durable but Telegram is still waiting.
			for (let i = 0; i < 120 && !typing; i++) await wait(100);
			assert.equal(typing, 1);
			const pendingVersion = await server.host.root(
				async (root) => (await (await root.get(Store, {})).read({ thing }, root))!.status.version,
				context,
			);
			const [sending] = await until(
				remote.connections,
				(r) => r[0]!.version === pendingVersion,
				within("pending", ctx),
			);
			await remote.change({ thing, version: sending!.version, action: "pause" }, ctx);
			const [paused] = await until(
				remote.connections,
				(r) => r[0]?.mode === "paused",
				within("pause in flight", ctx),
			);
			assert.equal(posts.length, 0);
			holdFirst = false;
			await remote.change({ thing, version: paused!.version, action: "retry" }, ctx);
			for (let i = 0; i < 160 && !posts.length; i++) await wait(100);
			assert.equal(remote.connections.value[0]?.mode, "active");
			assert.equal(posts.length, 1);
			assert.equal(posts[0]?.text, "First reply");
			assert.equal(String(posts[0]?.chat_id), "22");
			assert.equal(posts[0]?.reply_parameters.message_id, 7);
			assert.ok(typing);
			const [external] = (await until(place.children, (r) => !!r.rows.length, ctx)).rows;
			const session = external!.workspace;
			const jobs = await ctx.get(ThingsList, { workspace: session, kind: InstructionsKind.name, from: "above" });
			const [job] = (
				await until(jobs.list, (r) => r.rows.some((i) => i.letIn), within("inherited instructions", ctx))
			).rows.filter((i) => i.letIn);
			assert.ok(job?.fixed);
			const agents = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "here" });
			const [agent] = (await until(agents.list, (r) => !!r.rows.length, ctx)).rows;
			const ref = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, agent!)! });
			assert.equal((await until(ref.location, () => true, ctx))?.folder, join(server.home, "Bots", "Echo"));
			const profile = await ctx.get(BotProfile, { workspace });
			const primary = (await profile.openChat!({}, ctx)).session!;
			assert.notEqual(primary, session);
			await place.archiveWorkspace!({ workspace: primary, archived: true }, ctx);
			assert.deepEqual(await profile.primary!({}, ctx), {});
			await place.archiveWorkspace!({ workspace: session, archived: true }, ctx);
			await place.archiveWorkspace!({ workspace: session, archived: false }, ctx);
			assert.deepEqual(await profile.primary!({}, ctx), {});
			return { workspace, thing, session };
		}, context);
		const viewer = await person(server, { name: "Not owner", in: [workspace], role: "viewer" }, context);
		await (await server.client(viewer, context)).root(async (ctx) => {
			await assert.rejects(ctx.get(Manage, { workspace }));
		}, context);
		await server.host.root(async (ctx) => {
			const routes = await ctx.get(Store, {});
			const data = await routes.read({ thing }, ctx);
			assert.ok(data && !JSON.stringify(data).includes(token));
			assert.equal(data.session, session);
			const control = await ctx.get(SessionControl, { session: sessionOf(session) });
			await control.send(
				{ requestId: "unrelated", text: "private", author: { kind: "person", person: me.person, name: "Owner" } },
				ctx,
			);
			for (let i = 0; i < 80; i++) {
				if ((await control.answer({}, ctx)).answers.some((a) => a.text === "Pi only")) return;
				await wait(100);
			}
			assert.fail("missing local answer");
		}, context);

		server = await server.restart(context);
		inbox.push(update(8, "continue"));
		for (let i = 0; i < 120 && posts.length < 2; i++) await wait(100);
		assert.deepEqual(
			posts.map((p) => p.text),
			["First reply", "Third reply"],
		);
		const { target, conversation, origin, ref } = await (await server.client(me, context)).root(async (ctx) => {
			const remote = await ctx.get(Manage, { workspace });
			const [row] = await until(remote.connections, (r) => !!r.length, ctx);
			await remote.change({ thing, version: row!.version, action: "pause" }, ctx);
			inbox.push(update(9, "/new"), update(10, "after reset"));
			await wait(850);
			assert.equal(posts.length, 2);
			const [paused] = await until(remote.connections, (r) => r[0]?.mode === "paused", ctx);
			await remote.change({ thing, version: paused!.version, action: "retry" }, ctx);
			for (let i = 0; i < 120 && posts.length < 4; i++) await wait(100);
			assert.equal(posts.at(-1)?.text, "First reply");
			assert.equal(posts.length, 4);
			// Same DM/user and update numbers, another bot account. No shared state or destination.
			await remote.connect({ token: otherToken }, ctx);
			const rows = await until(remote.connections, (r) => r.length === 2, within("second connection", ctx));
			const other = rows.find((r) => r.bot === "5000")!;
			second.push(update(4, `/start ${other.code}`));
			const requests = await until(
				remote.connections,
				(r) => r.some((item) => item.mode === "approve"),
				within("other approval", ctx),
			);
			const otherRequest = requests.find((r) => r.mode === "approve")!;
			await remote.change({ thing: other.thing, version: otherRequest.version, action: "approve" }, ctx);
			second.push(update(7, "second account"));
			for (let i = 0; i < 90 && !elsewhere.length; i++) await wait(100);
			assert.deepEqual(elsewhere, ["First reply"]);
			assert.equal(posts.length, 4);
			const ref = await server.host.root(async (root) => {
				const store = await root.get(Store, {});
				const one = await store.read({ thing }, root);
				const two = await store.read({ thing: other.thing }, root);
				assert.ok(one?.session && two?.session);
				assert.notEqual(one.session, two.session);
				assert.notEqual(one.session, session);
				return one.token;
			}, context);
			const versionOf = (id: typeof thing) => remote.connections.value.find((r) => r.thing === id)!.version;
			await remote.change({ thing: other.thing, version: versionOf(other.thing), action: "disconnect" }, ctx);
			failPost = true;
			inbox.push({ ...update(10, "duplicate"), update_id: 11 }, update(12, "lost confirmation"));
			await until(remote.connections, (r) => r[0]?.mode === "error", within("uncertain delivery", ctx));
			assert.equal(posts.length, 5);
			assert.equal(posts.at(-1)?.reply_parameters.message_id, 12);
			failPost = false;
			await remote.change({ thing, version: versionOf(thing), action: "retry" }, ctx);
			inbox.push(update(13, "next turn"));
			for (let i = 0; i < 90 && posts.length < 6; i++) await wait(100);
			assert.equal(posts.length, 6);
			assert.equal(posts.at(-1)?.reply_parameters.message_id, 13);
			inbox.push(
				file(14, { document: { file_id: "denied" } }, 33),
				file(15, { document: { file_id: "missing" } }),
				file(16, { video: { file_id: "unsupported" } }),
				file(17, { document: { file_id: "doc", file_name: "../../notes.txt" }, caption: "Read this" }),
				file(18, {
					photo: [
						{ file_id: "thumb", width: 1, height: 1 },
						{ file_id: "photo", width: 2, height: 2 },
					],
				}),
				file(19, { voice: { file_id: "voice", mime_type: "audio/ogg" } }),
			);
			for (let i = 0; i < 150 && posts.length < 11; i++) await wait(100);
			assert.deepEqual(downloads, ["missing", "doc", "photo", "voice"]);
			assert.equal(posts[6]?.text, failed);
			assert.equal(posts[7]?.text, unsupported);
			assert.ok(posts[10]?.text.startsWith(voiceNotice));
			const target = await server.host.root(
				async (root) => (await (await root.get(Store, {})).read({ thing }, root))!.session!,
				context,
			);
			const agents = await ctx.get(ThingsList, { workspace: target, kind: AgentKind.name, from: "here" });
			const [agent] = (await until(agents.list, (r) => !!r.rows.length, ctx)).rows;
			const agentRef = await ctx.get(AgentKind.contract, { workspace: target, thing: idOf(AgentKind, agent!)! });
			const conversation = (await until(agentRef.main, (v) => !!v, ctx))!;
			const chat = await ctx.get(AgentConversation, { session: sessionOf(target), conversation });
			const page = await chat.entries!({ limit: 40 }, ctx);
			type Input = {
				kind: string;
				data?: { mentions?: { type: string; subject: { path: string }; label: string; outcome: string }[] };
			};
			const inputs = (page.items as Input[]).filter((entry) => entry.kind === "pi.harness.input");
			const mentions = inputs.flatMap((i) => i.data?.mentions ?? []);
			assert.deepEqual(
				mentions.map((m) => m.label),
				["notes.txt", "photo.jpg", "voice.ogg"],
			);
			// Files marks binary audio as cut: a path and size, not the bytes, reach the model.
			assert.deepEqual(
				mentions.map((m) => m.outcome),
				["expanded", "expanded", "cut"],
			);
			for (const mention of mentions) {
				assert.equal(mention.type, "pi.files.file");
				assert.ok(mention.subject.path.includes(join("uploads", target) + sep));
				assert.ok(mention.subject.path.startsWith(server.home + sep));
			}
			assert.equal(await readFile(mentions[0]!.subject.path, "utf8"), "document contents");
			await assert.rejects(ctx.get(Attachment, { session: sessionOf(target) }));
			assert.match(JSON.stringify(inputs), /Read this/);
			assert.ok(!JSON.stringify(inputs).includes(token));
			await server.host.root(async (r) => {
				const control = await r.get(SessionControl, { session: sessionOf(target) });
				await control.send(
					{
						requestId: "local-inbox",
						text: "Ask me locally",
						author: { kind: "person", person: me.person, name: "Owner" },
					},
					r,
				);
				for (let i = 0; i < 70; i++) {
					if ((await control.answer({}, r)).answers.some((a) => a.text === "Local question sent.")) return;
					await wait(100);
				}
				assert.fail("local question missing");
			}, context);
			inbox.push(update(20, "before opt in"));
			for (let i = 0; i < 80 && posts.at(-1)?.text !== "Awaiting in Pi."; i++) await wait(100);
			assert.equal(posts.at(-1)?.text, "Awaiting in Pi.");
			assert.equal(remote.connections.value[0]!.relay, false);
			assert.equal(cards.length, 0);
			await remote.change({ thing, version: versionOf(thing), action: "enableInbox" }, ctx);
			await until(remote.connections, (r) => r[0]?.relay === true, within("opt in", ctx));
			inbox.push(update(21, "ask"));
			for (let i = 0; i < 70 && cards.length < 4; i++) await wait(100);
			assert.equal(cards.length, 4);
			const origin = await server.host.root(async (r) => {
				const origins = await r.get(QuestionOrigin, {});
				for (const request of await origins.list({ session: sessionOf(target) }, r)) {
					const o = await origins.read({ request }, r);
					if (o?.conversation !== conversation) return o;
				}
			}, context);
			assert.ok(origin);
			return { target, conversation, origin, ref };
		}, context);
		server = await server.restart(context);
		await (await server.client(me, context)).root(async (ctx) => {
			const remote = await ctx.get(Manage, { workspace });
			await until(remote.connections, (r) => r.length > 0, ctx);
			const versionOf = (id: typeof thing) => remote.connections.value.find((r) => r.thing === id)!.version;
			const chat = await ctx.get(AgentConversation, { session: sessionOf(target), conversation });
			const childChat = await ctx.get(AgentConversation, {
				session: sessionOf(target),
				conversation: origin.conversation,
			});
			assert.doesNotMatch(JSON.stringify(cards), /password|private details|Local only/);
			const click = (id: number, user: number) => ({
				update_id: id,
				callback_query: {
					message: { ...update(101, cards[0]!.text).message, from: { id: 4000, is_bot: true } },
					data: cards[0]!.reply_markup.inline_keyboard[1]![0]!.callback_data,
					id: String(id),
					from: { id: user, is_bot: false },
				},
			});
			const typed = (id: number, text: string) =>
				file(id, {
					text,
					reply_to_message: { ...update(102, cards[1]!.text).message, from: { id: 4000, is_bot: true } },
				});
			inbox.push(
				file(22, {
					text: "Nested answer",
					reply_to_message: { ...update(104, cards[3]!.text).message, from: { id: 4000, is_bot: true } },
				}),
			);
			for (let i = 0; i < 70 && posts.at(-1)?.text !== "Final parent reply."; i++) await wait(100);
			const final = posts.filter((p) => p.text === "Final parent reply.");
			assert.equal(final.length, 1, JSON.stringify({ posts: posts.slice(-3), closed, errors: server.errors }));
			assert.equal(final[0]?.reply_parameters.message_id, 21);
			assert.equal(String(final[0]?.chat_id), "22");
			assert.doesNotMatch(JSON.stringify(posts), /Child result|Nested answer|Local question sent/);
			assert.deepEqual(elsewhere, ["First reply"]);
			// Re-reading the same native result after admission finds its exact submission;
			// it must not give the parent a second input. Count the attributed reports below.
			await server.host.root(async (r) => {
				const [receipt] = await (await r.get(Store, {})).history({ thing }, r);
				assert.ok(receipt && !receipt.pending);
				const trace = await r.get(Trace, { session: sessionOf(target) });
				assert.deepEqual(await trace.result(receipt.link, r), { pending: false, text: "Final parent reply." });
			}, context);
			// Leave the remaining Telegram cards open while two Pi-only asks arrive in this very session.
			await server.host.root(async (r) => {
				const control = await r.get(SessionControl, { session: sessionOf(target) });
				await control.send(
					{
						requestId: "concurrent-private",
						text: "Private request",
						author: { kind: "person", person: me.person, name: "Owner" },
					},
					r,
				);
				for (let i = 0; i < 80; i++) {
					if ((await control.answer({ entries: 20 }, r)).answers.some((a) => a.text === "Private turn.")) return;
					await wait(100);
				}
				assert.fail("missing private turn");
			}, context);
			inbox.push(click(23, 33), click(24, 22), click(25, 22), typed(26, "maybe"), typed(27, "Red"));
			for (let i = 0; i < 70 && closed.length < 3; i++) await wait(100);
			assert.deepEqual(confirmations, ["Unavailable. Check Pi.", "Answered in Pi", "Unavailable. Check Pi."]);
			assert.deepEqual(closed, [104, 101, 102]);
			const entries = async () => JSON.stringify((await chat.entries!({ limit: 60 }, ctx)).items);
			for (let i = 0; i < 60 && !(await entries()).includes("”: Red"); i++) await wait(100);
			const childEntries = async () => JSON.stringify((await childChat.entries!({ limit: 60 }, ctx)).items);
			for (let i = 0; i < 60 && !(await childEntries()).includes("”: Nested answer"); i++) await wait(100);
			assert.match(await childEntries(), /”: Nested answer/);
			const transcript = await entries();
			assert.doesNotMatch(transcript, /”: Nested answer/);
			assert.equal(cards.length, 4);
			assert.match(transcript, /”: Blue/);
			assert.match(transcript, /”: Red/);
			assert.doesNotMatch(transcript, /”: maybe/);
			// Replaying a queued button after pause must not answer the reissued prompt.
			await remote.change({ thing, version: versionOf(thing), action: "pause" }, ctx);
			const [paused] = await until(remote.connections, (r) => r[0]?.mode === "paused", ctx);
			const stale = click(28, 22);
			stale.callback_query.message.message_id = 103;
			stale.callback_query.data = cards[2]!.reply_markup.inline_keyboard[0]![0]!.callback_data;
			inbox.push(stale);
			await remote.change({ thing, version: paused!.version, action: "retry" }, ctx);
			for (let i = 0; i < 60 && confirmations.length < 4; i++) await wait(100);
			assert.equal(confirmations[3], "Unavailable. Check Pi.");
			assert.equal(cards.length, 5);
			assert.equal(closed.at(-1), 103);
			await remote.change({ thing, version: versionOf(thing), action: "disableInbox" }, ctx);
			await until(remote.connections, (r) => r[0]?.relay === false, within("opt out", ctx));
			const replay = click(29, 22);
			replay.callback_query.message.message_id = 105;
			replay.callback_query.data = cards[4]!.reply_markup.inline_keyboard[0]![0]!.callback_data;
			inbox.push(replay);
			for (let i = 0; i < 60 && confirmations.length < 5; i++) await wait(100);
			assert.equal(confirmations[4], "Unavailable. Check Pi.");
			await remote.change({ thing, version: versionOf(thing), action: "enableInbox" }, ctx);
			await until(remote.connections, (r) => r[0]?.relay === true, within("opt in again", ctx));
			inbox.push({ ...replay, update_id: 30 });
			for (let i = 0; i < 60 && confirmations.length < 6; i++) await wait(100);
			assert.equal(confirmations[5], "Unavailable. Check Pi.");
			assert.equal(cards.length, 5);
			await server.host.root(async (r) => {
				const history = await (await r.get(Store, {})).history({ thing }, r);
				assert.equal(history.length, 3);
				assert.ok(history.every((x) => x.link.person === me.person && x.link.user === "22" && x.link.dm === 21));
				assert.doesNotMatch(JSON.stringify(history), /Nested answer|Blue|Red/);
			}, context);

			const pending = await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx);
			const remaining = pending.rows.find((r) => r.description === "Which paint?");
			assert.ok(remaining);
			for (const question of ["Local only?", "Private A?", "Private B?", "Before opt-in?"])
				assert.ok(pending.rows.some((r) => r.description === question));
			assert.doesNotMatch(
				JSON.stringify({ posts, cards, elsewhere }),
				/Private A|Private B|Before opt-in|Private turn|Child result|Done\./,
			);
			assert.match(transcript, /Child result\./);
			const reports = (await chat.entries!({ limit: 100 }, ctx)).items.filter((item) => {
				const author = (item as { data?: { author?: { kind: string; conversation: string } } }).data?.author;
				return author?.kind === "subagent" && author.conversation === origin.conversation;
			});
			assert.equal(reports.length, 1);
			assert.match(JSON.stringify(reports), /Child result/);
			assert.ok(pending.rows.some((r) => r.description === "What is your password?"));
			await (await ctx.get(Request, { request: remaining.request })).answer!({ answer: { text: "Red" } }, ctx);
			assert.equal(posts.filter((p) => p.text === "Final parent reply.").length, 1);
			await remote.change({ thing, version: versionOf(thing), action: "reset" }, ctx);
			const [reset] = await until(remote.connections, (r) => r[0]?.mode === "pair", within("re-pair", ctx));
			assert.equal(reset?.relay, false);
			inbox.push(update(31, `/start ${reset!.code}`));
			const [again] = await until(remote.connections, (r) => r[0]?.mode === "approve", within("approve again", ctx));
			await remote.change({ thing, version: again!.version, action: "approve" }, ctx);
			await until(remote.connections, (r) => r[0]?.mode === "active", within("active again", ctx));
			assert.equal(remote.connections.value[0]?.relay, false);
			inbox.push({ ...replay, update_id: 32 });
			for (let i = 0; i < 60 && confirmations.length < 7; i++) await wait(100);
			assert.equal(confirmations[6], "Unavailable. Check Pi.");
			// Hold the external acknowledgement *after* native resolution. The same
			// consumer cannot inspect the follow-up until the injected change commits.
			const followProvider = await testModelProvider(
				server,
				{
					workspace: pi,
					by: me,
					name: "Interruption",
					script: [
						callAnswer("codemode", {
							code: `return await tools.pi__subagents__tools__spawn({name:"check",task:"Ask",model:{provider:"${child}",model:"faux-1",thinking:"off"},wait:true})`,
						}),
						"Parent waiting.",
						"Not for Telegram.",
					],
				},
				context,
			);
			const defaultsList = await ctx.get(ThingsList, {
				workspace,
				kind: SessionDefaultsKind.name,
				from: "here",
			});
			const [defaultsRow] = (await until(defaultsList.list, (r) => !!r.rows.length, ctx)).rows;
			const defaults = await ctx.get(SessionDefaultsKind.contract, {
				workspace,
				thing: idOf(SessionDefaultsKind, defaultsRow!)!,
			});
			await defaults.setFields!(
				{ model: { provider: followProvider, model: ids.model("faux-1"), thinking: "off" } },
				ctx,
			);
			let seq = 40;
			const lastReceipt = () =>
				server.host.root(async (r) => (await (await r.get(Store, {})).history({ thing }, r))[0]!, context);
			for (const change of ["parent", "child", "disableInbox", "reset"] as const) {
				if (!remote.connections.value[0]!.relay) {
					await remote.change({ thing, version: versionOf(thing), action: "enableInbox" }, ctx);
					await until(remote.connections, (r) => r[0]?.relay === true, within("enable", ctx));
				}
				const count: number = cards.length;
				inbox.push(update(seq++, "/new"), update(seq++, "delegate"));
				for (let i = 0; i < 90 && cards.length === count; i++) await wait(100);
				assert.equal(cards.length, count + 1, JSON.stringify(posts.slice(-2)));
				const answer = click(seq++, 22);
				answer.callback_query.message.message_id = 101 + count;
				answer.callback_query.message.text = cards[count]!.text;
				answer.callback_query.data = cards[count]!.reply_markup.inline_keyboard[0]![0]!.callback_data;
				const before = confirmations.length;
				gate = Promise.withResolvers<void>();
				inbox.push(answer);
				try {
					for (let i = 0; i < 70 && confirmations.length === before; i++) await wait(100);
					assert.equal(confirmations[before], "Answered in Pi");
					const receipt = await lastReceipt();
					assert.equal(receipt.pending, true);
					if (change === "parent" || change === "child") {
						await server.host.root(async (r) => {
							const control = await r.get(SessionControl, { session: sessionOf(receipt.session) });
							const target = change === "child" ? { conversation: receipt.link.conversation } : {};
							await control.send(
								{
									...target,
									requestId: "intervening",
									author: { kind: "person", person: me.person, name: "Local" },
									text: "Private intervention",
								},
								r,
							);
							for (let i = 0; i < 70; i++) {
								const result = await control.answer({ ...target, entries: 30 }, r);
								if (
									result.state === "idle" &&
									result.answers.some((a) => a.author?.kind === "person" && a.author.name === "Local")
								)
									return;
								await wait(100);
							}
							assert.fail("missing local turn");
						}, context);
					} else {
						await remote.change({ thing, version: versionOf(thing), action: change }, ctx);
						await until(remote.connections, (r) => r[0]?.relay === false, within("revoke pending", ctx));
					}
				} finally {
					gate.resolve();
					gate = undefined;
				}
				if (change === "child" || change === "parent") {
					for (let i = 0; i < 70 && (await lastReceipt()).pending; i++) await wait(100);
					assert.equal((await lastReceipt()).pending, false);
				}
				assert.doesNotMatch(JSON.stringify(posts), /Not for Telegram|Child result/);
			}
			await remote.change({ thing, version: versionOf(thing), action: "disconnect" }, ctx);
			await server.host.root(async (root) => {
				const secrets = await root.get(Secrets, {});
				await assert.rejects(secrets.get({ thing, token: ref }, root));
			}, context);
			assert.ok(!JSON.stringify(server.errors).includes(token));
			await until(remote.connections, (r) => !r.length, within("disconnect", ctx));
		}, context);
	},
);
