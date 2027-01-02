import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
	type Ctx,
	callerKeyOf,
	defineFacet,
	forbidden,
	idOf,
	NO_KIND,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	sessionOf,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, RolePersons, ServerRuntime, Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Continuation } from "../adda/continuation.ts";
import { Channel, Log } from "../adda/contract.ts";
import { ExternalReplies } from "../adda/external.ts";
import type { PrivateSelection } from "../adda/private-selection.ts";
import { Bot, BotProfile } from "../bots/contract.ts";
import { ExternalChats } from "../bots/external.ts";
import { Access, bridge, Restrict } from "./contract.ts";
import type { Delivery } from "./delivery.ts";
import { Attempts, fingerprint, serveAttempts } from "./delivery-server.ts";
import { continuationPrompt, privatePrompt, prompt, tag } from "./identity.ts";
import { Watch } from "./watch.ts";
import { Bookmarks, serveBookmarks } from "./watch-server.ts";

type Context = Ctx<PiRoamPrincipal>;
type Scope = {
	bot: WorkspaceId;
	person: PersonId;
	channel: WorkspaceId;
	thing: ThingId;
	root: number;
	revision?: number;
	selection?: PrivateSelection;
	continuation?: Continuation;
	watch?: string;
};
const denied = () => forbidden("Discussion unavailable");
async function check({ bot, person, channel, thing, root, selection, continuation, watch }: Scope, ctx: Context) {
	const things = await ctx.get(Things, {});
	const callerKey = callerKeyOf({ kind: "person", person });
	const [home, room, log, states] = await Promise.all([
		things.answerOf({ workspace: bot, thing: bot, callerKey }, ctx),
		things.answerOf({ workspace: channel, thing: channel, callerKey }, ctx),
		things.answerOf({ workspace: channel, thing, callerKey }, ctx),
		things.archivedOf({ workspaces: [bot, channel] }, ctx),
	]);
	if (
		(await ctx.get(WorkspaceKindOf, { workspace: bot })).kind.value !== Bot.name ||
		!home ||
		!home.ticks.includes("rename") ||
		(!selection && (await ctx.get(WorkspaceKindOf, { workspace: channel })).kind.value !== Channel.name) ||
		!room ||
		!room.ticks.includes("present") ||
		log?.kind !== Log.name ||
		log.depth !== 0 ||
		!log.ticks.includes("write") ||
		states.length !== 2 ||
		states.some((r) => r.archived)
	)
		throw denied();
	if (watch !== undefined && continuation?.kind !== "follow") throw denied();
	if (selection)
		await (await ctx.get(ExternalReplies, {})).verify({ workspace: channel, thing, person, root, selection }, ctx);
	if (continuation) {
		if (selection) throw denied();
		const source = await (await ctx.get(ExternalReplies, {})).source({ thing, root, bot, continuation }, ctx);
		if (continuation.kind === "follow") {
			const cursor = await (await ctx.get(Bookmarks, {})).get({ channel, thing, root, bot, person }, ctx);
			if (cursor?.generation !== watch || (cursor && continuation.question && source.position <= cursor.after))
				throw denied();
		}
		if (source.bot !== bot) await check({ channel, thing, root, person, bot: source.bot }, ctx);
	}
	const profile = await ctx.get(BotProfile, { workspace: bot });
	if ((await until(profile.profile, () => true, ctx)).paused) throw denied();
	return home.name;
}
async function prepare(workspace: WorkspaceId, ctx: Context) {
	const things = await ctx.get(Workspace, { workspace });
	await things.setShowsThings!({ shown: false }, ctx);
	const rows = async (from: "above" | "here") =>
		(await until((await ctx.get(ThingsList, { workspace, kind: NO_KIND, from })).list, () => true, ctx)).rows;
	const row = (await rows("here")).find((r) => r.fixed && r.kind === AgentKind.name);
	const thing = row && idOf(AgentKind, row);
	if (!thing) throw denied();
	const agent = await ctx.get(AgentKind.contract, { workspace, thing });
	await agent.moveLocation!({ location: null }, ctx);
	const model = await until(agent.model, () => true, ctx);
	if (!model) throw denied();
	for (const r of await rows("above")) {
		if (r.thing === model.provider || !r.hidden || r.kind === "pi.agent-to-agent.messages")
			await things.hideThing!({ thing: r.thing, shown: r.thing === model.provider }, ctx);
	}
	return { model, agentThing: thing };
}
// A private workspace can still admit inherited admins. Include group/thing roles
// anywhere on Pi and ask for effective rights on the exact fresh session.
async function audience(workspace: WorkspaceId, thing: ThingId, { person, selection, bot }: Scope, c: Context) {
	if (!selection) return;
	const things = await c.get(Things, {});
	const session = await c.get(Workspace, { workspace });
	const info = session.info.value;
	if (!info.present || !info.private || info.showsThings || info.kind !== SessionWorkspace.name || info.parent !== bot)
		throw denied();
	const people = (await c.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value;
	if (!people.includes(person)) throw denied();
	for (const id of people) {
		if (id === person || id === selection.peer) continue;
		const callerKey = callerKeyOf({ kind: "person", person: id });
		const [place, answer] = await Promise.all([
			things.answerOf({ workspace, thing: workspace, callerKey }, c),
			things.answerOf({ workspace, thing, callerKey }, c),
		]);
		if (place?.ticks.includes("present") || answer?.ticks.includes("read")) throw denied();
	}
}
type Grant = Scope & {
	name: string;
	expires: number;
	key: string;
	request: string | null;
	attempted?: boolean;
	reply?: number;
	answer?: string;
	publishing?: Promise<number>;
};
async function preview(scope: Scope, name: string, ctx: Context) {
	const { channel, thing, root, bot, person, watch, continuation, selection } = scope;
	const text = continuation
		? continuationPrompt(name, continuation)
		: selection
			? privatePrompt(name, selection)
			: prompt(
					name,
					await (await ctx.get(ExternalReplies, {})).root({ thing, root, revision: scope.revision ?? 0 }, ctx),
				);
	// Preserve pre-edit recovery keys when every source is still at version zero.
	const revisions = [
		selection?.revision ?? continuation?.revision ?? scope.revision ?? 0,
		...(selection?.items.map((item) => item.revision ?? 0) ?? []),
		continuation?.question?.revision ?? 0,
	];
	const key = fingerprint([
		person,
		bot,
		channel,
		thing,
		root,
		name,
		watch,
		selection?.peer,
		selection?.items.map((i) => i.reply),
		continuation?.kind,
		continuation?.reply,
		continuation?.question?.reply,
		text,
		...(revisions.some(Boolean) ? [revisions] : []),
	]);
	return { text, key };
}
export default defineFacet((host) => {
	const grants = new Map<string, Grant>();
	// Serialize the receipt lookup and send, even across separate client connections.
	const active = new Map<string, string>();
	function forget(grant: string) {
		const scope = grants.get(grant);
		if (scope) delete scope.answer;
		grants.delete(grant);
	}
	serveAttempts(host);
	serveBookmarks(host);
	host.serve(
		Watch,
		(location, principal, _, self) => {
			if (principal.kind !== "person") throw denied();
			const key = { ...location, person: principal.person };
			const bookmarks = self.get(Bookmarks, {});
			const found = self.liveQuery(bookmarks.one.at, key, { first: 1 });
			return {
				current: self.derive([found], ([page]) => [...page.rows]),
				start: async ({ name, continuation }, ctx) => {
					if (continuation.kind !== "follow" || continuation.question || (await check(key, ctx)) !== name)
						throw denied();
					const { bot, thing, root } = key;
					const source = await (await ctx.get(ExternalReplies, {})).source(
						{ thing, root, bot, continuation },
						ctx,
					);
					return bookmarks.start({ ...key, after: source.latest }, ctx);
				},
				// Removing one's own marker must still work if the bot was paused.
				stop: async ({ generation }, ctx) => {
					await bookmarks.stop({ ...key, generation }, ctx);
					const pending = [];
					for (const [id, scope] of grants) {
						if (scope.watch !== generation || scope.person !== key.person || scope.bot !== key.bot) continue;
						forget(id);
						if (scope.publishing) pending.push(scope.publishing);
					}
					await Promise.allSettled(pending);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		Access,
		({ bot }, principal, _, self) => {
			if (principal.kind !== "person") throw denied();
			const runtime = self.registry(ServerRuntime);
			const person = principal.person;
			function get(grant: string) {
				const scope = grants.get(grant);
				if (!scope || scope.person !== person || scope.bot !== bot) throw denied();
				if (scope.expires <= Date.now()) {
					forget(grant);
					throw denied();
				}
				return scope;
			}
			const attempts = self.get(Attempts, {});
			async function verify(grant: string, ctx: Context) {
				const scope = get(grant);
				try {
					const name = await check(scope, ctx);
					const reviewed = await preview(scope, name, ctx);
					if (scope.name !== name || reviewed.key !== scope.key) throw denied();
					get(grant);
					return reviewed.text;
				} catch (error) {
					forget(grant);
					throw error;
				}
			}
			async function status(grant: string, ctx: Context, locked = false): Promise<Delivery> {
				const scope = get(grant);
				await verify(grant, ctx);
				if (!locked && active.has(scope.key)) return "sending";
				if (scope.reply) return "posted";
				const { key, request, thing, root } = scope;
				if ((await attempts.find({ key }, ctx)) !== request) throw denied();
				get(grant);
				if (request) {
					const receipt = await (await ctx.get(ExternalReplies, {})).receipt(
						{ thing, root, person, bot, request },
						ctx,
					);
					get(grant);
					if (receipt) {
						scope.reply = receipt;
						delete scope.answer;
						return "posted";
					}
				}
				return scope.answer ? "post" : scope.attempted ? "renew" : request ? "again" : "ready";
			}
			async function publish(grant: string, ctx: Context) {
				const scope = get(grant);
				const { thing, root, selection, continuation, request } = scope;
				const replies = await ctx.get(ExternalReplies, {});
				const name = `${scope.name} · ${await tag(thing, root, bot)}`;
				await verify(grant, ctx);
				get(grant);
				if (!request || !scope.answer) throw denied();
				scope.publishing = replies.publish(
					{
						workspace: scope.channel,
						revision: scope.revision ?? 0,
						...(selection ? { selection } : {}),
						...(continuation ? { continuation } : {}),
						thing,
						root,
						bot,
						person,
						name,
						text: scope.answer,
						request,
					},
					ctx,
				);
				scope.reply = await scope.publishing;
				delete scope.answer;
				return scope.reply;
			}
			async function run(grant: string, mode: "ready" | "post" | "again", ctx: Context) {
				const scope = get(grant);
				if (active.has(scope.key)) throw denied();
				active.set(scope.key, grant);
				try {
					const current = await status(grant, ctx, true);
					get(grant);
					if (current === "posted" && scope.reply) return scope.reply;
					if (current !== mode || (mode !== "post" && scope.attempted)) throw denied();
					if (
						mode === "again" &&
						[...grants.values()].some(
							(other) => other.key === scope.key && other.answer && other.expires > Date.now(),
						)
					)
						throw denied();
					if (mode === "post") return await publish(grant, ctx);
					scope.attempted = true;
					const { selection } = scope;
					const child = await (await ctx.get(ExternalChats, {})).create(
						{ workspace: bot, person, name: "Adda discussion" },
						ctx,
					);
					try {
						const { model, agentThing } = await prepare(child, ctx);
						return await runtime.value.host.root(async (server) => {
							const session = sessionOf(child);
							const conversation = await (await server.get(Restrict, { session })).prepare(model, server);
							const control = await server.get(SessionControl, { session });
							const info = (await ctx.get(Workspace, { workspace: child })).info.value;
							const inherited = await ctx.get(ThingsList, { workspace: child, kind: NO_KIND, from: "above" });
							if (
								!info.present ||
								!info.private ||
								info.parent !== bot ||
								info.showsThings ||
								(await until(inherited.list, () => true, ctx)).rows.some(
									(r) => !r.hidden && r.thing !== model.provider,
								)
							)
								throw denied();
							await audience(child, agentThing, scope, ctx);
							get(grant);
							if (!scope.request) scope.request = await attempts.begin({ key: scope.key }, ctx);
							const text = await verify(grant, ctx);
							get(grant);
							await control.send(
								{
									conversation,
									requestId: grant,
									author: { kind: "plugin", plugin: bridge.name, name: "Adda" },
									text,
								},
								server,
							);
							for (;;) {
								get(grant);
								const result = await control.answer({ conversation, entries: 20 }, server);
								if (result.state === "idle") {
									const answer = result.answers[0];
									if (
										result.answers.length !== 1 ||
										answer?.author?.kind !== "plugin" ||
										answer.author.plugin !== bridge.name ||
										!answer.text.trim()
									)
										throw denied();
									await audience(child, agentThing, scope, ctx);
									if (answer.text.length > 4000) throw denied();
									get(grant).answer = answer.text;
									return publish(grant, ctx);
								}
								await wait(60, undefined, { signal: ctx.abortSignal });
							}
						}, ctx);
					} finally {
						// Only the fresh, non-primary session returned by this invocation. Never
						// look up a chat by name. Removal also checks parent at commit time.
						if (selection) {
							const info = (await ctx.get(Workspace, { workspace: child })).info.value;
							if (info.present && info.parent === bot && info.private && info.kind === SessionWorkspace.name)
								await (await ctx.get(Workspace, { workspace: bot })).removeWorkspace!(
									{ workspace: child },
									ctx,
								);
						}
					}
				} finally {
					active.delete(scope.key);
				}
			}
			return {
				grant: async ({ channel, thing, root, name, selection, continuation, watch, revision }, ctx) => {
					const scope = { channel, thing, root, person, bot, selection, continuation, watch, revision };
					if ((await check(scope, ctx)) !== name) throw denied();
					const { key } = await preview(scope, name, ctx);
					const request = await attempts.find({ key }, ctx);
					// Reopening an identical review may resume a pending publication, never
					// extend its expiry or attach a saved answer to a different grant.
					for (const [grant, g] of grants) {
						if (
							g.key === key &&
							g.expires > Date.now() &&
							g.request === request &&
							(g.answer || active.get(key) === grant || g.reply)
						)
							return { grant };
					}
					const grant = randomUUID();
					const lifetime = 300000;
					grants.set(grant, { ...scope, name, key, request, expires: Date.now() + lifetime });
					setTimeout(() => forget(grant), lifetime).unref();
					return { grant };
				},
				status: ({ grant }, ctx) => status(grant, ctx),
				acknowledge: async ({ grant }, ctx) => {
					if ((await status(grant, ctx)) !== "posted") throw denied();
					const { reply, key, request } = get(grant);
					if (!request || !reply) throw denied();
					await attempts.acknowledge({ key, request }, ctx);
					return reply;
				},
				revoke: async ({ grant }) => {
					const scope = get(grant);
					forget(grant);
					await scope.publishing?.catch(() => {});
					return null;
				},
				invoke: ({ grant }, ctx) => run(grant, "ready", ctx),
				retryPost: ({ grant }, ctx) => run(grant, "post", ctx),
				resend: ({ grant }, ctx) => run(grant, "again", ctx),
			};
		},
		{ admit: admitOwner },
	);
});
