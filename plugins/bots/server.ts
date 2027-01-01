import {
	type Admit,
	allow,
	bool,
	type Ctx,
	contribute,
	defineFacet,
	deny,
	eq,
	forbidden,
	idOf,
	int,
	json,
	mayMake,
	method,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	callerOf,
	callerOfPrincipal,
	givesTo,
	makeWorkspace,
	Things,
	WorkspaceKindOf,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import { modelOfferedCheck, nearestDefaults, SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Appearance, Bot, BotProfile, BotView, messages } from "./contract.ts";
import { ExternalChats } from "./external.ts";
import { changeFolder, localFolder } from "./folders.ts";
import { botsPlugin } from "./plugin.ts";

// The native Instructions thing owns the job, and Pi sessions own their transcripts.
const Id = str<WorkspaceId>();
const Settings = botsPlugin.table("settings", {
	version: 1,
	columns: { workspace: Id, appearance: json(Appearance, { version: 1 }), paused: bool() },
	key: ["workspace"],
});
const Key = { workspace: Id, person: PersonId };
const Primary = botsPlugin.table("primary-chat", {
	version: 1,
	columns: { ...Key, session: Id },
	key: ["workspace", "person"],
});
const Store = botsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		read: method(obj(Key), obj({ session: opt(Id) })),
		remember: method(obj({ ...Key, session: Id })),
		one: queries(obj({ appearance: Appearance, paused: bool() }), { at: obj({ workspace: Id }) }),
		create: method(obj({ workspace: Id, appearance: Appearance })),
		update: method(obj({ workspace: Id, appearance: opt(Appearance), paused: opt(bool()) })),
		remove: method(obj({ workspace: Id })),
	},
});

// Follow both grants. A shared viewer can read the profile but cannot change its job or settings.
const admit: Admit<typeof BotProfile, PiRoamPrincipal> = ({ workspace }, principal, self) => {
	const kind = self.get(WorkspaceKindOf, { workspace }).kind;
	const given = givesTo(self, workspace, callerOfPrincipal(principal));
	const jobs = self.get(ThingsList, { workspace, kind: InstructionsKind.name, from: "here" });
	return self.derive([kind, given, jobs.list], ([of, answers, list]) => {
		const row = list.rows.find((item) => item.fixed && item.letIn);
		const thing = row && idOf(InstructionsKind, row);
		if (of !== Bot.name || !Object.hasOwn(answers, workspace) || !row || !thing) return deny("bots: not present");
		const edit = answers[workspace]!.ticks.includes("rename") && row.ticks.includes("edit");
		const granted: ("edit" | "chat")[] = [];
		if (edit) granted.push("edit");
		if (principal.kind === "person") granted.push("chat");
		return allow({ thing, granted });
	});
};

function checkJob(job: string) {
	if (!job.trim()) throw forbidden("bots: empty job");
}

const Excluded = botsPlugin.table("external", { version: 1, columns: { session: Id }, key: ["session"] });
const Creating = botsPlugin.table("creating", {
	version: 1,
	columns: { workspace: Id, count: int() },
	key: ["workspace"],
});
export default defineFacet((host) => {
	host.serve(ExternalChats, (_, self) => {
		const excluded = self.table(Excluded),
			creating = self.table(Creating);
		return {
			create: async ({ workspace, person, name }, ctx) => {
				// Match the Bots composer when a bot has no configured default: nearest offer, first model.
				let model = (await nearestDefaults(workspace, ctx)).model;
				if (!model) {
					const models = await ctx.get(SessionModels, { workspace, agents: "new" });
					await until(models.complete, Boolean, ctx);
					const offered = (await models.list!({}, ctx)).findLast((row) => row.models.length);
					if (!offered) throw forbidden("bots: no model offered");
					model = { provider: offered.provider, model: offered.models[0]!.model, thinking: "medium" };
				}
				// Workspace and plugin writes commit separately. Fence adoption before publishing the child.
				// An interrupted creation fails closed: saved primaries still open, unknown children aren't adopted.
				await self.tx(async (tx) => {
					const row = await tx.get(creating, { workspace });
					tx.put(creating, { workspace, count: (row?.count ?? 0) + 1 });
				}, ctx);
				const { workspace: session } = await makeWorkspace(
					await ctx.get(Things, {}),
					SessionWorkspace,
					{ workspace, name, input: { shared: false, model }, by: { kind: "person", person } },
					ctx,
				);
				await self.tx(async (tx) => {
					const row = await tx.get(creating, { workspace });
					tx.put(excluded, { session });
					if (row) tx.update(creating, { workspace }, { count: row.count - 1 });
				}, ctx);
				return session;
			},
			eligible: ({ workspace, sessions }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(creating, { workspace }))?.count) return [];
					const result: WorkspaceId[] = [];
					for (const session of sessions) if (!(await tx.get(excluded, { session }))) result.push(session);
					return result;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(excluded, { session });
					return null;
				}, ctx),
		};
	});
	contribute(host, botsPlugin.id("external-cleanup"), (self) => {
		const chats = self.get(ExternalChats, {});
		self.contribute(SessionRemoved, async (session, ctx) => {
			await chats.forget({ session }, ctx);
		});
	});
	host.serve(Store, (_params, self) => {
		const rows = self.table(Settings);
		const primary = self.table(Primary);
		const creating = self.table(Creating);
		return {
			read: (key, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(primary, key);
					return row ? { session: row.session } : {};
				}, ctx),
			remember: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(primary, row);
					return null;
				}, ctx),
			one: self.queries(
				rows,
				{
					map: ({ appearance, paused }) => ({ appearance, paused }),
					reads: ["appearance", "paused"],
				},
				{
					at: ({ workspace }: { workspace: WorkspaceId }) =>
						query(Settings).where((row) => eq(row.workspace, workspace)),
				},
			),
			create: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, { ...row, paused: false });
					return null;
				}, ctx),
			update: ({ workspace, ...patch }, ctx) =>
				self.tx(async (tx) => {
					tx.update(rows, { workspace }, patch);
					return null;
				}, ctx),
			remove: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(rows, key);
					tx.delete(creating, key);
					tx.deleteWhere(primary, (r) => eq(r.workspace, key.workspace));
					return null;
				}, ctx),
		};
	});
	workspaceServer(host, Bot, {
		making: async ({ workspace, parent, name, by, input }, ctx) => {
			checkJob(input.job);
			const caller = callerOf(by);
			const above = await nearestDefaults(parent, ctx);
			const location = await localFolder(parent, caller, input.folder ?? name, ctx);
			await (await ctx.get(Store, {})).create({ workspace, appearance: input.appearance }, ctx);
			return {
				private: true,
				opensWith: { kind: "view", view: BotView },
				requires: [
					{ kind: "answer", workspace: parent, thing: location.machine, caller, tick: "use" },
					...(above.model ? [modelOfferedCheck(parent, above.model)] : []),
				],
				things: [
					{
						kind: SessionDefaultsKind,
						name: "Session defaults",
						fixed: true,
						input: { defaults: { ...above, location: { kind: "folder", location } } },
					},
					{ kind: InstructionsKind, name: "Job", fixed: true, input: { text: input.job } },
				],
			};
		},
		deleted: async (workspace, ctx) => {
			await (await ctx.get(Store, {})).remove({ workspace }, ctx);
		},
	});
	// Concurrent tabs share a single resolution, never across principals.
	const opening = new Map<string, Promise<{ session?: WorkspaceId }>>();
	host.serve(
		BotProfile,
		({ workspace }, principal, { thing }, self) => {
			const store = self.get(Store, {});
			const rows = self.liveQuery(store.one.at, { workspace }, { first: 1 });
			const place = self.get(Workspace, { workspace });
			const instructions = self.get(InstructionsKind.contract, { workspace, thing });
			const primary = async (ctx: Ctx<PiRoamPrincipal>) => {
				if (principal.kind !== "person") throw forbidden("bots: people only");
				const saved = await store.read({ person: principal.person, workspace }, ctx);
				// Only visible, present, direct session children qualify. Never follow a raw stored ID.
				const chats = (await until(place.children, () => true, ctx)).rows.filter(
					(r) => r.kind === SessionWorkspace.name && r.presence.kind === "present",
				);
				if (chats.some((r) => r.workspace === saved.session)) return saved.session;
				const eligible = await (await ctx.get(ExternalChats, {})).eligible(
					{ workspace, sessions: chats.map((r) => r.workspace) },
					ctx,
				);
				return eligible.sort()[0];
			};
			return {
				primary: async (_, ctx) => {
					const session = await primary(ctx);
					return session ? { session } : {};
				},
				changeFolder: async ({ session, location }, ctx) => {
					if (principal.kind !== "person" || (await primary(ctx)) !== session)
						throw forbidden("bots: primary changed", { message: messages.message("changed") });
					await changeFolder(workspace, session, location, callerOfPrincipal(principal), ctx);
					if (session) await store.remember({ person: principal.person, workspace, session }, ctx);
					return null;
				},
				profile: self.derive([rows, instructions.text!], ([result, job]) => ({ ...result.rows[0]!, job })),
				openChat: async ({ model }, ctx) => {
					if (principal.kind !== "person") throw forbidden("bots: people only");
					const key = { person: principal.person, workspace };
					const id = JSON.stringify(key);
					const pending = opening.get(id);
					if (pending) return pending;
					const resolve = async () => {
						let session = await primary(ctx);
						if (!session) {
							if (
								rows.value.rows[0]?.paused ||
								!place.makeWorkspace ||
								!place.makes ||
								!mayMake(await until(place.makes, () => true, ctx), SessionWorkspace)
							)
								return {};
							({ workspace: session } = await place.makeWorkspace(
								{
									kind: SessionWorkspace.name,
									name: place.info.value.name,
									input: { shared: false, ...(model ? { model } : {}) },
								},
								ctx,
							));
						}
						await store.remember({ ...key, session }, ctx);
						return { session };
					};
					const current = resolve();
					opening.set(id, current);
					try {
						return await current;
					} finally {
						opening.delete(id);
					}
				},
				update: async ({ job, ...patch }, ctx) => {
					if (job !== undefined) {
						checkJob(job);
						if (!instructions.set) throw forbidden("bots: cannot edit job");
						await instructions.set({ text: job }, ctx);
					}
					if (patch.paused !== undefined || patch.appearance !== undefined)
						await store.update({ workspace, ...patch }, ctx);
					return null;
				},
			};
		},
		{ admit },
	);
});
