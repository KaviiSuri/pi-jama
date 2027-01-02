import { contribute, defineFacet, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, hook, ToolTask, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { beginWith } from "../../lib/option-worker.ts";
import { HelperTree, WithWorktree } from "./contract.ts";
import { chatWorktreePlugin } from "./plugin.ts";

export default defineFacet((host) => {
	beginWith(host, chatWorktreePlugin.id("begin"), WithWorktree);
	contribute(host, chatWorktreePlugin.id("helpers"), (self) => {
		const settings = self.registry(SessionSettings);
		const session = self.registry(WorkerRuntime).value.session;
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: chatWorktreePlugin.id("helpers"),
				hooks: [
					hook(ToolTask, {
						beforeTool: async (call, api, context) => {
							// null explicitly inherits. A supplied folder is native Pi's to resolve.
							if (call.name !== "pi__subagents__tools__spawn" || call.arguments.location !== undefined) return;
							const current = settings.value;
							if (!current?.known || current.main !== conversationKey(api.conversationId)) return;
							const name = String(call.arguments.name);
							if ([...current.conversations.values()].some((c) => c.name === name && !c.archived)) return;
							const key = `helper-${call.id}`;
							let folder = await api.memo<string | null>(key, context);
							if (folder === undefined) {
								try {
									const made = await chord(
										async (ctx) =>
											(await ctx.get(HelperTree, { session })).make({ name, key: uuidv7().slice(-12) }, ctx),
										context,
									);
									folder = await api.memo(key, made, context);
								} catch (error) {
									return {
										block: `Could not prepare the helper worktree: ${String(error)}. No helper started.`,
									};
								}
							}
							if (folder) return { arguments: { ...call.arguments, location: { folder } } };
						},
					}),
				],
			}),
		]);
	});
});
