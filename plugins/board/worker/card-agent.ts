// The session's side of `CardAgent`: puts the board's words and pictures in front of the agent.

import {
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	type JsonValue,
	type PiRoamPrincipal,
	Question,
	SessionRequests,
	SessionRequestWrites,
	until,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import { defineDoc, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Ask } from "../../inbox/contract.ts";
import { BoardKind } from "../contract.ts";
import { CardAgent } from "../own.ts";
import { boardPlugin } from "../plugin.ts";
import { endpoint } from "../shared/address.ts";
import { downloaded, PICTURE_MAX, PICTURES } from "./access.ts";
import { nativeMethods } from "./native.ts";

/** How long a new session may take to get its model, and how often to look. */
const MODEL_MS = 15_000;

const MODEL_LOOK_MS = 100;

/**
 * Waits until the session's agent has its model: a session made a moment ago may be ready before its providers' models
 * arrived, and a message placed then fails with `no_model`. One that gets none goes on, so the failure is said.
 */
async function modelled(
	open: OpenHarness,
	settings: SettingsNow,
	ctx: Context,
	target?: ConversationKey,
): Promise<void> {
	if (settings?.known !== true || settings.model === null) return;
	const conversation = await open.durable.conversation(conversationId(target ?? settings.main), ctx);
	const end = Date.now() + MODEL_MS;
	while (conversation !== undefined && (await conversation.agent(ctx)).model === undefined && Date.now() < end)
		await new Promise((resolve) => setTimeout(resolve, MODEL_LOOK_MS));
}

/** The mention a picture in a message is placed as. */
const PICTURE = boardPlugin.id("picture") as unknown as MentionTypeName;

/** Where vendor/auto-title keeps the last name it gave: the same declaration, as it exports none. */
const LastTitle = defineDoc<{ name: string }>({
	kind: "narumiruna.auto-title.last-title",
	scope: "session",
	version: 1,
	initial: () => ({ name: "" }),
	checkpointWhen: () => true,
});

export function serveCardAgent(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		CardAgent,
		({ session: key }, _principal, _admitted, self) => {
			const { session, conversation } = endpoint(key);
			const harness = self.registry(SessionHarness);
			const runtime = self.registry(WorkerRuntime);
			const settings = self.registry(SessionSettings);
			return {
				...nativeMethods(key, harness, settings, runtime.value.host),
				say: async ({ board: id, author, text, pictures, requestId }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					await open.ready(ctx);
					await modelled(open, settings.value, ctx, conversation);
					await open.submit(
						conversation,
						{
							text,
							requestId,
							author,
							// A result can race a new turn after the server observes idle. Never interrupt it.
							whenBusy:
								requestId.startsWith("results:") || requestId.startsWith("queue:") ? "followUp" : "steer",
							mentions: async (_deadline, context) => ({
								text,
								mentions: await runtime.value.host.root(async (root) => {
									const shown = [];
									if (pictures.length > 0) {
										const target = await root.get(BoardKind.contract, { workspace: session, thing: id });
										for (const picture of pictures.slice(0, PICTURES)) {
											// One that can't be read is still named in the text.
											const got = await downloaded(target, picture.id, PICTURE_MAX, root).catch(
												() => undefined,
											);
											if (got?.data === undefined) continue;
											shown.push({
												mention: {
													type: PICTURE,
													subject: { file: picture.id },
													label: picture.name,
													at: 0,
													end: 0,
													outcome: "expanded" as const,
												},
												content: [
													{ type: "text" as const, text: `Attachment ${picture.name}:` },
													{
														type: "image" as const,
														data: got.data.toString("base64"),
														mimeType: picture.mime,
													},
												],
											});
										}
									}
									return shown;
								}, context),
							}),
						},
						ctx,
					);
					return null;
				},
				asking: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const requests = await root.get(SessionRequests, { session });
						const { rows } = await requests.page({ closed: false, limit: 100 }, root);
						return rows.some((row) => !conversation && !row.type.startsWith(`${boardPlugin.name}.`));
					}, ctx),
				raise: async ({ type, input, key }, ctx) => {
					const now = await until(settings, (value) => value?.known === true, ctx);
					if (now?.known !== true) throw new Error("the session has no conversation");
					return runtime.value.host.root(async (root) => {
						const writes = await root.get(SessionRequestWrites, { session });
						const raised = await writes.raise(
							{
								type,
								input: input as JsonValue,
								why: "",
								origin: { conversation: String(conversationId(conversation ?? now.main)), toolCall: key },
								// No tool waits for it: the board follows it.
								invocation: "1",
							},
							root,
						);
						return raised.request;
					}, ctx);
				},
				dropQuestions: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const { rows } = await (await root.get(SessionRequests, { session })).page(
							{ closed: false, limit: 100 },
							root,
						);
						const writes = await root.get(SessionRequestWrites, { session });
						for (const row of rows)
							if (!conversation && (row.type === Question.name || row.type === Ask.name))
								await writes.withdraw({ request: row.request }, root);
						return null;
					}, ctx),
				titled: async (_args, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					await open.ready(ctx);
					return (await open.durable.snapshot(LastTitle, ctx))?.name ?? "";
				},
				withdraw: ({ request }, ctx) =>
					runtime.value.host.root(async (root) => {
						await (await root.get(SessionRequestWrites, { session })).withdraw({ request }, root);
						return null;
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("kanbanestrator: the server only")),
		},
	);
}

type SettingsNow =
	| { readonly known: true; readonly main: ConversationKey; readonly model: unknown }
	| { readonly known: false }
	| undefined
	| null;
