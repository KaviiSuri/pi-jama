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
export default defineFacet((host) => {
	// Short-lived, one answer per grant. Restart discards all authority.
	const grants = new Map<
		string,
		Scope & { name: string; expires: number; running?: boolean; reply?: number; publishing?: Promise<number> }
	>();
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
						grants.delete(id);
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
				if (!scope || scope.person !== person || scope.bot !== bot || scope.expires <= Date.now()) throw denied();
				return scope;
			}
			return {
				grant: async ({ channel, thing, root, name, selection, continuation, watch }, ctx) => {
					const scope = { channel, thing, root, person, bot, selection, continuation, watch };
					if ((await check(scope, ctx)) !== name) throw denied();
					if (!selection && !continuation) await (await ctx.get(ExternalReplies, {})).root({ thing, root }, ctx);

					const grant = randomUUID();
					const lifetime = 300000;
					grants.set(grant, { ...scope, name, expires: Date.now() + lifetime });
					// Evict checked DM text even when this is the last grant on a quiet Pi.
					setTimeout(() => grants.delete(grant), lifetime).unref();
					return { grant };
				},
				revoke: async ({ grant }) => {
					const scope = get(grant);
					grants.delete(grant);
					// Publication and revoke cannot acknowledge in reverse commit order.
					await scope.publishing?.catch(() => {});
					return null;
				},
				invoke: async ({ grant }, ctx) => {
					const scope = get(grant);
					const { thing, root, selection, continuation } = scope;
					try {
						if ((await check(scope, ctx)) !== scope.name) throw denied();
					} catch (error) {
						grants.delete(grant);
						throw error;
					}
					get(grant);
					if (scope.reply) return scope.reply;
					if (scope.running) throw denied();
					scope.running = true;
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
							const replies = await ctx.get(ExternalReplies, {});
							const text = continuation
								? continuationPrompt(scope.name, continuation)
								: selection
									? privatePrompt(scope.name, selection)
									: prompt(scope.name, await replies.root({ thing, root }, ctx));
							const label = `${scope.name} · ${await tag(thing, root, bot)}`;
							await audience(child, agentThing, scope, ctx);
							const name = await check(scope, ctx);
							if (name !== scope.name) throw denied();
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
									if ((await check(scope, ctx)) !== name) throw denied();
									get(grant);
									scope.publishing = replies.publish(
										{
											workspace: scope.channel,
											...(selection ? { selection } : {}),
											...(continuation ? { continuation } : {}),
											thing,
											root,
											bot,
											person,
											name: label,
											text: answer.text,
											request: `bot:${grant}`,
										},
										ctx,
									);
									scope.reply = await scope.publishing;
									return scope.reply;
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
				},
			};
		},
		{ admit: admitOwner },
	);
});
