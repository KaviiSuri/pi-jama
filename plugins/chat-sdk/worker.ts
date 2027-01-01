import { allow, constant, defineFacet, deny, type PluginName, until } from "@earendil-works/pi-roam/v1";
import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { Attachment } from "./attachment.ts";
import { serveTrace } from "./trace-worker.ts";

// SessionControl.send accepts plain text only. Use the same submit and file expansion as Pi's composer.
export default defineFacet((host) => {
	serveTrace(host);
	host.serve(
		Attachment,
		(_, __, ___, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			return {
				send: async ({ requestId, name, caption, label, path, machine }, ctx) => {
					const open = await until(harness, (v) => !!v, ctx);
					const state = await until(settings, (v) => v !== undefined, ctx);
					if (!open || !state?.known || state.ended) throw new Error("Session unavailable");
					const conversation = state.main;
					const expansion = await ctx.get(Expansion, {});
					const text = `@${label}${caption ? `\n${caption}` : ""}`;
					const mentions = [
						{
							type: "pi.files.file" as MentionTypeName,
							subject: { machine, path },
							label,
							at: 0,
							end: label.length + 1,
						},
					];
					await open.submit(
						conversation,
						{
							requestId: `kavii.chat-sdk:${requestId}`,
							author: { kind: "plugin", plugin: "kavii.chat-sdk" as PluginName, name },
							text,
							mentions: (deadline, context) =>
								expansion.expand({ conversation, text, mentions, deadline }, context),
						},
						ctx,
					);
					return null;
				},
			};
		},
		{ admit: (_, principal) => constant(principal.kind === "server" ? allow({}) : deny("Server only")) },
	);
});
