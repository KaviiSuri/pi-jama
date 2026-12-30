// The question tool every session gets, and the gate that sends Pi's own long questions to it.
import { agentTool, defineFacet, obj, SessionRequestReceipt, Workspace } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension, hook, raiseAsAgents, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { checkArtifact } from "./check-artifact.ts";
import { Ask, AskFields, AskTools, faultOf, SWITCHES } from "./contract.ts";
import { AskDesk } from "./own.ts";
import { inboxPlugin } from "./plugin.ts";
import { serveVoice } from "./voice.ts";

const ASK = agentTool(AskTools.name, "ask");
const PIS_ASK = agentTool(Workspace.name, "ask");

export default defineFacet((host, self) => {
	serveVoice(host);
	switchedTools(self, AskTools, [ask()]);
	switchesTools(self, AskTools, {
		description: `Asking people: \`${ASK}\` puts one short question with buttons into their Inbox. Use it instead of asking in the chat.`,
		names: SWITCHES,
		seed: "Asking people",
	});
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: inboxPlugin.id("short"),
			hooks: [
				hook(ToolTask, {
					beforeTool: async (call) => (call.name === PIS_ASK ? { block: `Use ${ASK} for this.` } : undefined),
				}),
			],
		}),
	]);
});

function ask() {
	return defineTool({
		name: ASK,
		description:
			"Asks the people of this session one question, in their Inbox. Only for what you can't settle yourself. Returns at " +
			"once: end your turn if you can't go on without the answer, which comes to this conversation as a message.",
		parameters: obj(AskFields),
		structuredOutputSchema: SessionRequestReceipt,
		execute: async (input, _api, context) => {
			const fault = faultOf(input);
			if (fault !== undefined) throw new Error(fault);
			if (input.artifact) await chord((ctx) => checkArtifact(input.artifact, ctx), context);
			const receipt = await raiseAsAgents(Ask, { input, why: "" }, context);
			await chord(async (ctx) => {
				const who = ctx.principal;
				if (who?.kind !== "worker") throw new Error("only a session's agent asks here");
				const desk = await ctx.get(AskDesk, { session: who.session });
				await desk.follow({ request: receipt.request, question: input.question }, ctx);
			}, context);
			return answered(receipt);
		},
	});
}
