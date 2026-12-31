import { defineFacet, reportError, SessionRequestWrites } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { Chat, Inspect } from "./contract.ts";
import { created } from "./created.ts";
import { chatPullsPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: chatPullsPlugin.id("created"),
			hooks: [
				hook(ToolTask, {
					afterTool: async (call, result, api, context) => {
						const made = created(call, result);
						if (!made) return;
						try {
							await chord(async (ctx) => {
								if (ctx.principal?.kind !== "worker") return;
								const { session } = ctx.principal;
								const chat = await ctx.get(Chat, { session });
								if (!(await chat.ordinary({}, ctx))) return;
								// Like board offers, retries have one durable origin. A push never raises a request.
								const writes = await ctx.get(SessionRequestWrites, { session });
								await writes.raise(
									{
										type: Inspect.name,
										input: made.ref,
										why: "",
										origin: { conversation: String(api.conversationId), toolCall: made.key },
										invocation: "1",
									},
									ctx,
								);
							}, context);
						} catch (error) {
							reportError("pulls: could not add the PR to Inbox", error, context);
						}
						return undefined;
					},
				}),
			],
		}),
	]);
});
