import {
	type Context,
	idOf,
	type RegistryValue,
	type SessionId,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, type Location, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import {
	defineExtension,
	defineTask,
	hook,
	InboxDoc,
	LiveDoc,
	ToolTask,
	type WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { boardPlugin } from "../plugin.ts";
import { address, endpoint } from "../shared/address.ts";
import { Helpers } from "./helper-state.ts";

// A background owner keeps each native conversation alive beyond the initiating turn.
// Board delivery replaces the per-message carrier: only one channel reports results.
const Anchor = defineTask<null, { phase: "done" }, null>({
	name: boardPlugin.id("anchor"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_, runtime, ctx) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), ctx),
	},
	abort: (_, runtime, ctx) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
});

export const nativeExtension = defineExtension({
	name: boardPlugin.id("native"),
	tasks: [Anchor],
	hooks: [
		hook(ToolTask, {
			beforeTool: async (_, api, ctx) => {
				const key = conversationKey(api.conversationId);
				if ((await api.snapshot(Helpers, ctx))?.frozen[key])
					return { block: "This helper has handed off its assignment. Use the linked successor." };
			},
		}),
	],
});
export function nativeMethods(
	target: SessionId,
	harness: RegistryValue<OpenHarness | undefined>,
	settings: RegistryValue<SessionSettings | undefined | null>,
	host: WorkerRuntime["host"],
) {
	const { session, conversation } = endpoint(target);
	async function access(ctx: Context) {
		const open = (await until(harness, (v) => !!v, ctx))!;
		await open.ready(ctx);
		const current = settings.value;
		if (!current?.known || current.ended || !open.objects) throw Error("No active lead");
		const spawn = withTicks(open.objects.agent, "spawn");
		if (!spawn) throw Error("Lead cannot manage helpers");
		return { open, current, spawn };
	}
	return {
		spawn: async (
			{ key, name, location, model }: { key: string; name: string; location?: Location; model?: ModelChoice },
			ctx: Context,
		) => {
			const { open, current, spawn } = await access(ctx);
			await host.root(async (root) => {
				const list = await root.get(ThingsList, { workspace: session, kind: SubagentToolsKind.name, from: "" });
				const { rows } = await until(list.list, () => true, root);
				for (const row of rows) {
					const thing = idOf(SubagentToolsKind, row);
					if (!thing || (await open.objects!.given(SubagentToolsKind, thing, root)) !== "last") continue;
					const use = withTicks(await root.get(SubagentToolsKind.contract, { workspace: session, thing }), "use");
					if (use && (await until(use.enabled, () => true, root))) return;
				}
				throw Error("Subagents disabled here");
			}, ctx);
			const child = await open.durable.commit(async (tx) => {
				const doc = await tx.doc(Helpers);
				if (doc.created[key]) return doc.created[key];
				const anchor = await tx.createTask(Anchor, null, {
					ownership: { kind: "conversation" },
					conversationId: conversationId(current.main),
					background: true,
				});
				const record = await tx.createConversation({ ownership: { kind: "task", taskId: anchor } });
				const created = conversationKey(record.id);
				doc.created[key] = created;
				return created;
			}, ctx);
			if (!current.conversations.get(child)?.name)
				await host.root(
					(root) =>
						spawn.addAgent(
							{ conversation: child, name, ...(location ? { location } : {}), ...(model ? { model } : {}) },
							root,
						),
					ctx,
				);
			await until(settings, (s) => s?.known === true && !!s.conversations.get(child)?.name, ctx);
			await open.ready(ctx);
			return address(session, child);
		},
		freeze: async (_: object, ctx: Context) => {
			const { open, current } = await access(ctx);
			if (!conversation) throw Error("Not a helper");
			const choice = current.conversations.get(conversation);
			if (
				!choice?.name ||
				((choice.tools || choice.archived) && !(await open.durable.snapshot(Helpers, ctx))?.frozen[conversation])
			)
				return null;
			const id = conversationId(conversation);
			const last = await open.durable.commit(async (tx) => {
				const doc = await tx.doc(Helpers);
				if (doc.frozen[conversation]) return doc.last[conversation] ?? "";
				if (
					!Object.values(doc.created).includes(conversation) ||
					(await tx.doc(LiveDoc, id)).run ||
					(await tx.doc(InboxDoc, id)).items.length
				)
					return null;
				doc.frozen[conversation] = true;
				return doc.last[conversation] ?? "";
			}, ctx);
			if (last === null) return null;
			const history = await (await open.durable.conversation(id, ctx))!.entries(
				{ order: "descending" },
				80,
				undefined,
				ctx,
			);
			return {
				last,
				history: history.items
					.toReversed()
					.flatMap((e) =>
						(e.model ?? []).flatMap((m) =>
							m.role === "user" || m.role === "assistant"
								? [
										typeof m.content === "string"
											? m.content
											: m.content
													.filter((p) => p.type === "text")
													.map((p) => p.text)
													.join(" "),
									]
								: [],
						),
					)
					.join("\n")
					.slice(-16000),
			};
		},
		retire: async (_: object, ctx: Context) => {
			const { open, spawn } = await access(ctx);
			if (!conversation) throw Error("Not a helper");
			await host.root(async (root) => {
				await spawn.setTools({ conversation, tools: [] }, root);
				await withTicks(open.objects!.agent, "archive")!.archiveAgent({ conversation, archived: true }, root);
			}, ctx);
			return null;
		},
	};
}
