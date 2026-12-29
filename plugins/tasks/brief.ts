// The project's lead reads the board afresh in every request, whatever its conversation says.
import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineExtension,
	GenerationTask,
	hook,
	ROOT_CONVERSATION_ID,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionTasks } from "./contract.ts";
import { tasksPlugin } from "./plugin.ts";

export function briefLead(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, tasksPlugin.id("brief"), (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		const pending = new Map<number, { key: string; version: string }[]>();
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: tasksPlugin.id("brief"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, context) => {
							if (api.conversationId !== ROOT_CONVERSATION_ID) return undefined;
							const { text, updates } = await chord(
								async (ctx) => (await ctx.get(SessionTasks, { session })).brief({}, ctx),
								context,
							);
							if (updates?.length) pending.set(api.taskId, updates);
							else pending.delete(api.taskId);
							if (!text) return undefined;
							return { messages: [...messages, { role: "user", content: text, timestamp: api.now() }] };
						},
						// Only acknowledge a completed turn. Failed attempts and tool rounds still need the brief.
						afterResponse: async (message, api, context) => {
							const updates = pending.get(api.taskId);
							pending.delete(api.taskId);
							if (!updates || message.stopReason !== "stop") return;
							await chord(
								async (ctx) => (await ctx.get(SessionTasks, { session })).seen({ updates }, ctx),
								context,
							);
						},
					}),
				],
			}),
		]);
	});
}
