import {
	type Admit,
	allow,
	bool,
	defineFacet,
	deny,
	eq,
	forbidden,
	idOf,
	json,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	ThingsList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { callerOfPrincipal, givesTo, WorkspaceKindOf, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { Appearance, Bot, BotProfile, BotView } from "./contract.ts";
import { botsPlugin } from "./plugin.ts";

// Only presentation and the new-chat switch belong to Bots. The native thing owns the job.
const Id = str<WorkspaceId>();
const Settings = botsPlugin.table("settings", {
	version: 1,
	columns: { workspace: Id, appearance: json(Appearance, { version: 1 }), paused: bool() },
	key: ["workspace"],
});
const Store = botsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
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
		return allow({ thing, granted: edit ? ["edit" as const] : [] });
	});
};

function checkJob(job: string) {
	if (!job.trim()) throw forbidden("bots: empty job");
}

export default defineFacet((host) => {
	host.serve(Store, (_params, self) => {
		const rows = self.table(Settings);
		return {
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
					return null;
				}, ctx),
		};
	});
	workspaceServer(host, Bot, {
		making: async ({ workspace, input }, ctx) => {
			checkJob(input.job);
			await (await ctx.get(Store, {})).create({ workspace, appearance: input.appearance }, ctx);
			return {
				private: true,
				opensWith: { kind: "view", view: BotView },
				things: [{ kind: InstructionsKind, name: "Job", fixed: true, input: { text: input.job } }],
			};
		},
		deleted: async (workspace, ctx) => {
			await (await ctx.get(Store, {})).remove({ workspace }, ctx);
		},
	});
	host.serve(
		BotProfile,
		({ workspace }, _principal, { thing }, self) => {
			const store = self.get(Store, {});
			const rows = self.liveQuery(store.one.at, { workspace }, { first: 1 });
			const instructions = self.get(InstructionsKind.contract, { workspace, thing });
			return {
				profile: self.derive([rows, instructions.text!], ([result, job]) => ({ ...result.rows[0]!, job })),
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
