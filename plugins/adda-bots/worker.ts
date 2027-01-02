import { allow, constant, defineFacet, deny, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Restrict } from "./contract.ts";
export default defineFacet((host) => {
	host.serve(
		Restrict,
		(_, __, ___, self) => {
			const harness = self.registry(SessionHarness),
				settings = self.registry(SessionSettings);
			return {
				prepare: async (model, ctx) => {
					const open = await until(harness, (v) => !!v, ctx);
					if (!open) throw new Error("No worker");
					await open.ready(ctx);
					const state = settings.value;
					if (
						!state?.known ||
						state.ended ||
						state.location ||
						state.model?.provider !== model.provider ||
						state.model.model !== model.model ||
						(await open.location(state.main, ctx))
					)
						throw new Error("Unsafe session");
					const chat = await open.durable.conversation(conversationId(state.main), ctx);
					if (!chat || (await chat.entries({}, 1, undefined, ctx)).items.length)
						throw new Error("Expected a fresh child conversation");
					// Durable persists this selection on this conversation only, including on resume.
					await chat.configure({ extensions: [], tools: [], modelTools: [], maxTurns: 1 }, ctx);
					const agent = await chat.agent(ctx);
					if (
						agent.model?.provider !== model.provider ||
						agent.model.modelId !== model.model ||
						agent.maxTurns !== 1 ||
						agent.tools.length ||
						agent.callable.length ||
						agent.deferred.length ||
						agent.extensions.length ||
						agent.sections.length ||
						agent.instructions ||
						agent.cwd
					)
						throw new Error("Unrestricted agent");
					return state.main;
				},
			};
		},
		{ admit: (_, principal) => constant(principal.kind === "server" ? allow({}) : deny("Server only")) },
	);
});
