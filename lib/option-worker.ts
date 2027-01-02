// Before a new session's first request: what was chosen beside the composer it was started in. The request waits for as
// long as that takes. After an idea of PepijnSenders' worktrees plugin (MIT).
import {
	awaitWithContext,
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineExtension,
	GenerationTask,
	type Harness,
	type HookApi,
	hook,
	type Message,
	ROOT_CONVERSATION_ID,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { StartWith } from "./option.ts";
import type { Begun } from "./option-server.ts";

/** What the person wrote first, without the lines about who wrote it. */
function firstWords(messages: readonly Message[]): string {
	const said = messages.find((message) => message.role === "user")?.content;
	const parts =
		typeof said === "string" ? [said] : (said ?? []).flatMap((part) => (part.type === "text" ? [part.text] : []));
	return parts
		.filter((part) => !part.startsWith("<sender"))
		.join("\n")
		.trim();
}

/** `name`: the hook's, in the plugin's own names. */
export function beginWith(
	host: FacetHost<PiRoamPrincipal>,
	name: `${string}.${string}`,
	begin:
		| StartWith
		| ((
				session: SessionId,
				text: string,
				api: HookApi,
				context: Context,
				harness: Harness | undefined,
		  ) => Promise<Begun>),
): void {
	contribute(host, name as never, (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		const sessionHarness = typeof begin === "function" ? self.registry(SessionHarness) : undefined;
		let asked = false;
		let note = "";
		self.contribute(HarnessPlugins, [
			defineExtension({
				name,
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, context) => {
							if (api.conversationId !== ROOT_CONVERSATION_ID) return undefined;
							if (!asked && !messages.some((message) => message.role === "assistant")) {
								asked = true;
								const text = firstWords(messages).slice(0, 50_000);
								// The run would go on without it if this threw, in a place nobody chose.
								const answer = await (typeof begin === "function"
									? begin(session, text, api, context, sessionHarness?.value?.durable)
									: chord(async (ctx) => (await ctx.get(begin, { session })).begin({ text }, ctx), context)
								).catch((error: unknown) => ({
									kind: "note" as const,
									note: `What the person chose beside the composer (${name}) failed: ${error instanceof Error ? error.message : String(error)}. Tell them exactly that, and do nothing else.`,
								}));
								if (answer.kind === "end") await awaitWithContext(new Promise<never>(() => {}), context);
								if (answer.kind === "note") note = answer.note;
							}
							if (note === "") return undefined;
							return { messages: [...messages, { role: "user", content: note, timestamp: api.now() }] };
						},
					}),
				],
			}),
		]);
	});
}
