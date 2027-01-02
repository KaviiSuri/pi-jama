// The question tool every session gets, and the gate that sends Pi's own long questions to it.
import { agentTool, defineFacet, obj, SessionRequestReceipt, Workspace } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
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
import { AskDesk, ExplanationFields, PublishExplanation } from "./own.ts";
import { inboxPlugin } from "./plugin.ts";
import { serveVoice } from "./voice.ts";

const ASK = agentTool(AskTools.name, "ask");
const PIS_ASK = agentTool(Workspace.name, "ask");

export default defineFacet((host, self) => {
	serveVoice(host);
	switchedTools(self, AskTools, [ask(), clarify()]);
	switchesTools(self, AskTools, {
		description: `Inbox: \`${ASK}\` asks for a necessary decision, permission or physical action. Never duplicate a board request.`,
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
		execute: async (input, api, context) => {
			const fault = faultOf(input);
			if (fault !== undefined) throw new Error(fault);
			if (input.artifact) await chord((ctx) => checkArtifact(input.artifact, ctx), context);
			// Trace a delegated input back to the main conversation as it was when it sent
			// the task. A later turn (or a person writing directly to a child) cannot claim it.
			const source = await api.commit(async (tx) => {
				let id = api.conversationId;
				let before: Parameters<typeof tx.scanEntries>[0]["maxEntryId"];
				for (let depth = 0; depth < 8; depth++) {
					const { items } = await tx.scanEntries(
						{ conversationId: id, order: "descending", ...(before ? { maxEntryId: before } : {}) },
						100,
					);
					const input = items.find((e) => inputAuthor(e) || e.model?.[0]?.role === "user");
					const author = inputAuthor(input);
					if (!input || author?.kind !== "conversation" || !author.main) return author;
					before = input.id;
					id = conversationId(author.conversation);
				}
				return undefined;
			}, context);
			const receipt = await raiseAsAgents(Ask, { input, why: "" }, context);
			await chord(async (ctx) => {
				const who = ctx.principal;
				if (who?.kind !== "worker") throw new Error("only a session's agent asks here");
				const desk = await ctx.get(AskDesk, { session: who.session });
				await desk.follow(
					{
						request: receipt.request,
						question: input.question,
						conversation: conversationKey(api.conversationId),
						...(source?.kind === "plugin" ? { source } : {}),
					},
					ctx,
				);
			}, context);
			return answered(receipt);
		},
	});
}
function clarify() {
	return defineTool({
		name: agentTool(AskTools.name, "clarify"),
		description:
			"Respond to an Inbox Wait, what? token with a clearer version of the same question and short context in plain text. Do not reply in chat or open a new request.",
		parameters: obj(ExplanationFields),
		structuredOutputSchema: obj({}),
		execute: async (input, api, context) => {
			await chord(async (ctx) => {
				const who = ctx.principal;
				if (who?.kind !== "worker") throw new Error("Worker only");
				await (await ctx.get(PublishExplanation, { session: who.session })).publish(
					{ ...input, conversation: conversationKey(api.conversationId) },
					ctx,
				);
			}, context);
			return answered({});
		},
	});
}
