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
		/** A chat is the lead from its first message on, or never. */
		let other = false;
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: tasksPlugin.id("brief"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, context) => {
							if (other || api.conversationId !== ROOT_CONVERSATION_ID) return undefined;
							const { text } = await chord(
								async (ctx) => (await ctx.get(SessionTasks, { session })).brief({}, ctx),
								context,
							);
							other = text === "";
							if (other) return undefined;
							return { messages: [...messages, { role: "user", content: text, timestamp: api.now() }] };
						},
					}),
				],
			}),
		]);
	});
}
