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
	type PiRoamPrincipal,
	sessionOf,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime, Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { Channel, Log } from "../adda/contract.ts";
import { ExternalReplies } from "../adda/external.ts";
import { Bot, BotProfile } from "../bots/contract.ts";
import { ExternalChats } from "../bots/external.ts";
import { Access, bridge, Restrict } from "./contract.ts";

type Context = Ctx<PiRoamPrincipal>;
type Scope = { bot: WorkspaceId; person: PersonId; channel: WorkspaceId; thing: ThingId; root: number };
const denied = () => forbidden("Discussion unavailable");
async function check({ bot, person, channel, thing }: Scope, ctx: Context) {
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
		(await ctx.get(WorkspaceKindOf, { workspace: channel })).kind.value !== Channel.name ||
		!room ||
		!room.ticks.includes("present") ||
		log?.kind !== Log.name ||
		log.depth !== 0 ||
		!log.ticks.includes("write") ||
		states.length !== 2 ||
		states.some((r) => r.archived)
	)
		throw denied();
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
	return model;
}
export default defineFacet((host) => {
	// Short-lived, one answer per grant. Restart discards all authority.
	const grants = new Map<
		string,
		Scope & { expires: number; running?: boolean; reply?: number; publishing?: Promise<number> }
	>();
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
				grant: async ({ channel, thing, root }, ctx) => {
					const scope = { channel, thing, root, person, bot };
					await check(scope, ctx);
					await (await ctx.get(ExternalReplies, {})).root({ thing, root }, ctx);
					for (const [id, g] of grants) if (g.expires <= Date.now()) grants.delete(id);
					const grant = randomUUID();
					grants.set(grant, { ...scope, expires: Date.now() + 300000 });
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
					const { thing, root } = scope;
					await check(scope, ctx);
					get(grant);
					if (scope.reply) return scope.reply;
					if (scope.running) throw denied();
					scope.running = true;
					const child = await (await ctx.get(ExternalChats, {})).create(
						{ workspace: bot, person, name: "Adda discussion" },
						ctx,
					);
					const model = await prepare(child, ctx);
					return runtime.value.host.root(async (server) => {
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
						const text = await replies.root({ thing, root }, ctx);
						const name = await check(scope, ctx);
						get(grant);
						await control.send(
							{
								conversation,
								requestId: grant,
								author: { kind: "plugin", plugin: bridge.name, name: "Adda" },
								text: `Answer as ${name} in this shared Adda discussion.\n${text}`,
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
								if ((await check(scope, ctx)) !== name) throw denied();
								get(grant);
								scope.publishing = replies.publish(
									{
										workspace: scope.channel,
										thing,
										root,
										bot,
										person,
										name,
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
				},
			};
		},
		{ admit: admitOwner },
	);
});
