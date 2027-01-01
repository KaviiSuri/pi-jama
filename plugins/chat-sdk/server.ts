import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
	type Context as CallContext,
	type Ctx,
	callerKeyOf,
	contribute,
	defineFacet,
	forbidden,
	type Host,
	type PersonId,
	type PiRoamPrincipal,
	type PluginName,
	sessionOf,
	type ThingId,
	until,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	admitOwner,
	makeThing,
	OneThing,
	OwnerAccess,
	ServerRuntime,
	Things,
	thingServer,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineKeep,
	machineAnswer,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { Bot } from "../bots/contract.ts";
import { ExternalChats } from "../bots/external.ts";
import { Attachment } from "./attachment.ts";
import { Connection, Manage } from "./contract.ts";
import { decide, decisionUpdate, sync } from "./decisions.ts";
import { voiceNotice } from "./media.ts";
import { chatPlugin } from "./plugin.ts";
import { type Data, MAX_CONNECTIONS, Store, serveStore } from "./store.ts";
import { Telegram } from "./telegram.ts";
import { attach } from "./uploads.ts";

type Context = Ctx<PiRoamPrincipal>;
const plugin = "kavii.chat-sdk" as PluginName;
function pairing() {
	return { mode: "pair" as const, code: randomBytes(12).toString("hex"), expires: Date.now() + 600000, user: "" };
}
function edit(data: Data, changes: Partial<Data["status"]>, patch: Partial<Omit<Data, "status">> = {}): Data {
	return { ...data, ...patch, status: { ...data.status, ...changes, version: data.status.version + 1 } };
}
async function check(workspace: WorkspaceId, person: PersonId, ctx: Context, thing?: ThingId) {
	const callerKey = callerKeyOf({ kind: "person", person });
	const things = await ctx.get(Things, {});
	const access = await ctx.get(OwnerAccess, { callerKey });
	const place = await ctx.get(WorkspaceKindOf, { workspace });
	const [state] = await things.archivedOf({ workspaces: [workspace] }, ctx);
	if (
		!(await until(access.owner, () => true, ctx)) ||
		(await until(place.kind, () => true, ctx)) !== Bot.name ||
		state?.archived !== false
	)
		throw forbidden("chat-sdk: inactive bot");
	if (thing) {
		const answer = await things.answerOf({ workspace, thing, callerKey }, ctx);
		if (answer?.kind !== Connection.name || answer.depth !== 0) throw forbidden("chat-sdk: inactive connection");
	}
	return things;
}

export default defineFacet((host) => {
	serveStore(host);
	const running = new Map<ThingId, { cancel: (reason: Error) => void; done: Promise<void> }>();
	const cancel = (thing: ThingId) => running.get(thing)?.cancel(new Error("Connection changed"));
	thingServer(host, Connection, {
		implement: () => ({}),
		deleted: async (thing, ctx) => {
			cancel(thing);
			await (await ctx.get(Store, {})).remove({ thing }, ctx);
			await (await ctx.get(Secrets, {})).keepOnly({ thing }, ctx);
		},
	});
	host.serve(
		Manage,
		({ workspace }, principal, _, object) => {
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
			const grants = object.liveQuery(object.get(Store, {}).grants.at, { workspace }, { first: MAX_CONNECTIONS });
			const rows = object.liveQuery(object.get(Store, {}).routes.at, { workspace }, { first: MAX_CONNECTIONS });
			return {
				connections: object.derive([rows, grants], ([page, enabled]) =>
					page.rows
						.filter((r) => r.person === person)
						.map((r) => ({
							...r.status,
							relay: enabled.rows.some(
								(g) => g.thing === r.status.thing && g.person === person && g.user === r.status.user,
							),
						})),
				),
				connect: async ({ token }, ctx) => {
					const things = await check(workspace, person, ctx);
					if (!/^\d{4,20}:[\w-]{20,128}$/.test(token)) throw forbidden("chat-sdk: invalid token");
					const tg = new Telegram(async () => token, ctx.abortSignal ?? AbortSignal.timeout(35000));
					const bot = await tg.identify().catch(() => {
						throw forbidden("chat-sdk: could not verify Telegram bot");
					});
					const { thing } = await makeThing(
						things,
						Connection,
						{ workspace, name: `Telegram ${bot}`, input: {}, by: { kind: "person", person } },
						ctx,
					);
					const bytes = Buffer.from(token);
					try {
						const ref = await (await ctx.get(Secrets, {})).put({ thing, value: bytes }, ctx);
						await (await ctx.get(Store, {})).write(
							{
								workspace,
								person,
								token: ref,
								status: { thing, bot, version: 1, ...pairing() },
								offset: 0,
								seenAt: 0,
								pending: 0,
								lastMessage: 0,
								session: null,
							},
							ctx,
						);
					} catch {
						await things.remove({ thing }, ctx);
						throw forbidden("chat-sdk: unable to connect; check vault and existing connections");
					} finally {
						bytes.fill(0);
					}
					return null;
				},
				change: async ({ thing, version, action }, ctx) => {
					const routes = await ctx.get(Store, {});
					const data = await routes.read({ thing }, ctx);
					if (!data || data.workspace !== workspace || data.person !== person || data.status.version !== version)
						throw forbidden("chat-sdk: connection changed");
					const things = await check(workspace, person, ctx);
					const { mode, user, expires } = data.status;
					let next: Data;
					switch (action) {
						case "enableInbox":
						case "disableInbox":
							await check(workspace, person, ctx, thing);
							await routes.consent({ thing, version, enable: action === "enableInbox" }, ctx);
							cancel(thing);
							return null;
						case "approve":
							if (mode !== "approve" || expires < Date.now()) throw forbidden("chat-sdk: request expired");
							next = edit(data, { mode: "active", expires: 0 });
							break;
						case "retry":
							if (mode !== "paused" && mode !== "error") throw forbidden("chat-sdk: not stopped");
							next = edit(data, user ? { mode: "active" } : pairing());
							break;
						case "reset":
							next = edit(data, pairing(), { session: null, pending: 0 });
							break;
						case "pause":
							if (mode !== "active") throw forbidden("chat-sdk: not active");
							next = edit(data, { mode: "paused" });
							break;
						case "disconnect":
							cancel(thing);
							await routes.remove({ thing }, ctx);
							await (await ctx.get(Secrets, {})).keepOnly({ thing }, ctx);
							await things.remove({ thing }, ctx);
							return null;
					}
					await routes.write(next, ctx);
					// Approval and retry may already have started the next consumer.
					if (action === "pause" || action === "reset") cancel(thing);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);

	contribute(host, chatPlugin.id("poll"), (self) => {
		const machines = self.registry(MachineConnections);
		const runtime = self.registry(ServerRuntime);
		const store = self.get(Store, {});
		const routes = self.liveQuery(store.routes.all, {}, { first: MAX_CONNECTIONS });
		const changes = self.writable(0);
		const wake = () => changes.set(changes.value + 1);
		self.on(routes, wake);
		// One consumer per connection. Wake on configuration changes or when an old consumer
		// releases its slot after a rapid pause/resume. No idle timers or database scans.
		self.onLive(async (ctx) => {
			let seen = 0;
			try {
				while (!ctx.abortSignal?.aborted) {
					seen = await until(changes, (n) => n !== seen, ctx);
					for (const row of routes.value.rows) {
						const { thing } = row.status;
						if (!enabled(row) || running.has(thing)) continue;
						const work = withCancel(ctx);
						const done = consume(
							thing,
							() => runtime.value.host,
							() => machines.value,
							work.context,
						).finally(() => {
							running.delete(thing);
							work.cancel(new Error("Stopped"));
							if (!ctx.abortSignal?.aborted) wake();
						});
						running.set(thing, { cancel: work.cancel, done });
					}
				}
			} catch (error) {
				if (!ctx.abortSignal?.aborted) throw error;
			} finally {
				await Promise.allSettled([...running.values()].map((job) => job.done));
			}
		});
	});
});
function enabled({ status }: Data) {
	return status.mode === "active" || (status.mode === "pair" && Date.now() < status.expires);
}

// A fresh server root per poll releases worker references and permission watches between updates.
async function consume(
	thing: ThingId,
	host: () => Host<PiRoamPrincipal>,
	machines: () => MachineKeep,
	context: CallContext,
) {
	while (!context.abortSignal?.aborted) {
		try {
			const keep = await host().root(async (root) => {
				const store = await root.get(Store, {});
				const row = await store.read({ thing }, root);
				if (!row || !enabled(row)) return false;
				try {
					await poll(row, machines, root, host());
					return true;
				} catch {
					if (!context.abortSignal?.aborted) {
						const latest = await store.read({ thing }, root);
						if (latest && enabled(latest)) await store.write(edit(latest, { mode: "error" }), root);
					}
					return false;
				}
			}, context);
			if (!keep) return;
		} catch {
			if (context.abortSignal?.aborted) return;
			// A root lost during reload or a stale revision. Back off before re-reading the lease.
			await wait(1500, undefined, { signal: context.abortSignal }).catch(() => {});
		}
	}
}
async function poll(data: Data, machines: () => MachineKeep, ctx: Context, host: Host<PiRoamPrincipal>) {
	const { workspace, person, token, status } = data;
	const { thing } = status;
	const routes = await ctx.get(Store, {});
	const secrets = await ctx.get(Secrets, {});
	async function current() {
		const things = await check(workspace, person, ctx, thing);
		if ((await routes.read({ thing }, ctx))?.status.version !== data.status.version)
			throw new Error("Connection changed");
		return things;
	}
	async function save(next: Data) {
		await routes.write(next, ctx);
		data = next;
	}
	const tg = new Telegram(async () => {
		await current();
		return withSecret(secrets, { thing, token }, (b) => new TextDecoder().decode(b), ctx);
	}, ctx.abortSignal ?? AbortSignal.timeout(600000));
	// Telegram can choose a random new sequence after a week of inactivity. Queued updates expire after one day.
	const offset = Date.now() - data.seenAt > 6 * 86400000 ? 0 : data.offset;
	async function liveSession() {
		const session = data.session;
		if (!session) return null;
		const things = await current();
		const info = await things.answerOf(
			{ workspace: session, thing: session, callerKey: callerKeyOf({ kind: "person", person }) },
			ctx,
		);
		const [state] = await things.archivedOf({ workspaces: [session] }, ctx);
		return info?.above?.[0] === workspace && state?.archived === false ? session : null;
	}
	if (await liveSession()) await sync(host, data, tg, ctx);
	const update = await tg.next(offset);
	if (!update || update.update_id < offset) return;
	if (!Number.isSafeInteger(update.update_id)) throw new Error("Invalid update");
	const dm = tg.dm(update);
	const checkpoint = { offset: update.update_id + 1, seenAt: Date.now(), pending: 0 };
	if (decisionUpdate(update)) {
		async function authorize() {
			if (!(await liveSession())) throw new Error("Inactive session");
			await current();
		}
		const accepted =
			status.mode === "active" &&
			(!dm || dm.number > data.lastMessage) &&
			(await decide(host, data, tg, update, authorize, ctx));
		await save(edit(data, {}, checkpoint));
		if (update.callback_query) await tg.acknowledge(update.callback_query.id, accepted).catch(() => {});
		else if (!accepted && dm?.user === status.user && status.mode === "active")
			await tg
				.postMessage(dm.thread, { raw: "Could not confirm your answer. Check the question in Pi." }, dm.id)
				.catch(() => {});
		return;
	}
	if (status.mode === "pair" && dm?.text === `/start ${status.code}` && Date.now() < status.expires) {
		await save(edit(data, { mode: "approve", user: dm.user, code: "" }, { ...checkpoint, lastMessage: dm.number }));
		return;
	}
	if (
		!dm ||
		status.mode !== "active" ||
		dm.user !== status.user ||
		dm.number <= data.lastMessage ||
		/^\/start(?:\s|$)/.test(dm.text)
	) {
		await save(edit(data, {}, checkpoint));
		return;
	}
	const completed = { ...checkpoint, lastMessage: dm.number };
	const post = (text: string) => tg.postMessage(dm.thread, { raw: text }, dm.id);
	if (/^\/new\s*$/i.test(dm.text)) {
		for (const card of await routes.cards({ thing }, ctx))
			if (card.message) await tg.close(status.user, card.message).catch(() => {});
		await save(edit(data, {}, { ...completed, session: null }));
		await post("Your next message starts a new chat.");
		return;
	}
	const media = dm.media;
	const bytes = typeof media === "object" ? await tg.attachment(media) : media;
	if (typeof bytes === "string") {
		await current();
		await save(edit(data, {}, completed));
		await post(bytes);
		return;
	}
	const things = await current();
	let session = await liveSession();
	if (!session) {
		if (data.pending === checkpoint.offset) throw new Error("Pending session unavailable");
		session = await (await ctx.get(ExternalChats, {})).create(
			{ workspace, person, name: `Telegram · ${status.user}` },
			ctx,
		);
	}
	// Before send, commit the target. A crash can replay this same request only in this same session.
	await save(edit(data, {}, { session, pending: checkpoint.offset }));
	const control = await ctx.get(SessionControl, { session: sessionOf(session) });
	const requestId = `${thing}:${dm.id}`;
	const name = `Telegram ${status.user} · ${status.bot}/${dm.number}`;
	await current();
	if (bytes && typeof media === "object") {
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		if (!machine) throw new Error("No local machine");
		const caller = { kind: "person" as const, person };
		checkMachine(machine, caller, await machineAnswer(things, session, machine, caller, ctx));
		const host = await machines().reach(machine, ThisDevice.name, ctx);
		if (!host) throw new Error("Local uploads unavailable");
		const path = await attach(host.uploads, session, requestId, media.label, bytes);
		await current();
		const caption = media.voice
			? `Voice note (audio only). Do not send audio to transcription services. ${dm.caption}`.trimEnd()
			: dm.caption;
		await (await ctx.get(Attachment, { session: sessionOf(session) })).send(
			{ requestId, name, caption, label: media.label, path, machine },
			ctx,
		);
	} else await control.send({ requestId, author: { kind: "plugin", plugin, name }, text: dm.text }, ctx);
	let typing = 0;
	for (;;) {
		if (Date.now() >= typing) {
			typing = Date.now() + 4000;
			await tg.startTyping(dm.thread).catch(() => {});
		}
		const result = await control.answer({ entries: 100 }, ctx);
		const match = result.answers.find(
			(a) => a.author?.kind === "plugin" && a.author.plugin === plugin && a.author.name === name,
		);
		if (match || result.state === "idle") {
			// Telegram has no idempotency key. Claim delivery before HTTP; never repeat an uncertain send.
			await save(edit(data, {}, completed));
			const answer = match?.text ?? "No final reply. Check this chat in Pi.";
			await post(typeof media === "object" && media.voice ? `${voiceNotice}\n\n${answer}` : answer);
			return;
		}
		await wait(400, undefined, { signal: ctx.abortSignal });
	}
}
