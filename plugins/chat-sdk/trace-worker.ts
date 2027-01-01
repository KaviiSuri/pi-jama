import {
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type PluginName,
	SessionRequests,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId, inputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Ask } from "../inbox/contract.ts";
import { type Link, Trace } from "./trace.ts";

// Native non-waiting carriers report to the parent themselves. Only a waited
// spawn that completed successfully and won't archive the child needs help.
export function waitedSpawn(
	carrier: { state: { status: string; outcome?: { status: string } }; input: unknown },
	asking: number,
) {
	const input = carrier.input as
		| { to?: number; first?: boolean; from?: number; waits?: { archive?: boolean; reply?: boolean } }
		| undefined;
	return (
		carrier.state.status === "terminal" &&
		carrier.state.outcome?.status === "completed" &&
		input?.to === asking &&
		input.first === true &&
		input.from === undefined &&
		input.waits?.archive === false &&
		input.waits.reply === false
	);
}
const stop = { pending: false, text: "" };
const wait = { pending: true, text: "" };
const plugin = "kavii.chat-sdk" as PluginName;
export function serveTrace(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		Trace,
		({ session }, _, __, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			async function trace(link: Link, follow: boolean, ctx: Context) {
				const open = await until(harness, (v) => !!v, ctx);
				const state = await until(settings, (v) => v !== undefined, ctx);
				if (!open || !state?.known || state.ended || state.conversations.get(link.conversation)?.archived)
					return stop;
				const main = conversationId(state.main);
				const asking = conversationId(link.conversation);
				const parent = await open.durable.conversation(main, ctx);
				if (!parent) return stop;
				return parent.commit(async (tx) => {
					// Require a *completed* bridge submission, not just matching text or a recent author.
					const key = `${link.thing}:${link.user}:${link.dm}`;
					const original =
						(await tx.submissionByRequest(main, `inputs:plugin:${plugin}:${key}`)) ??
						(await tx.submissionByRequest(main, `${plugin}:${key}`));
					const placement =
						(await tx.submissionByRequest(asking, `card:${link.request}`)) ??
						(await tx.submissionByRequest(asking, `raised:${link.request}`));
					if (
						original?.type !== "input" ||
						original.status !== "done" ||
						placement?.type !== "write" ||
						placement.status !== "done" ||
						placement.entry <= original.entry ||
						placement.entry >= original.answer
					)
						return stop;
					const card = await tx.entry(placement.entry);
					if (card?.kind !== "pi.things.request" || (card.data as { request?: string })?.request !== link.request)
						return stop;
					const from = await tx.entry(original.entry);
					const sender = inputAuthor(from);
					if (sender?.kind !== "plugin" || sender.plugin !== plugin) return stop;
					const nested = main !== asking;
					const answer = await tx.submissionByRequest(asking, `answer:${link.request}`);
					const resume = `${plugin}:result:${link.request}`;
					const returned = nested ? await tx.submissionByRequest(main, resume) : answer;
					const inputs = async (id: typeof main, min: typeof original.entry, max?: typeof original.entry) => {
						const page = await tx.scanEntries(
							{ conversationId: id, minEntryId: min, ...(max ? { maxEntryId: max } : {}) },
							200,
						);
						if (page.next) return [];
						return page.items.filter((e) => inputAuthor(e) || e.model?.some((m) => m.role === "user")).reverse();
					};
					const rootInputs = await inputs(main, original.entry, follow ? undefined : original.answer);
					if (
						rootInputs[0]?.id !== original.entry ||
						(rootInputs.length > 1 && (rootInputs.length !== 2 || rootInputs[1]?.id !== returned?.entry))
					)
						return stop;
					const child = state.conversations.get(link.conversation);
					if (nested) {
						const owner = (await tx.conversation(asking))?.owner;
						if (!child?.name || owner?.conversationId !== main) return stop;
						const childInputs = await inputs(asking, original.entry, follow ? undefined : placement.entry);
						const author = inputAuthor(childInputs[0]);
						if (
							author?.kind !== "conversation" ||
							!author.main ||
							author.conversation !== state.main ||
							(childInputs.length > 1 && (childInputs.length !== 2 || childInputs[1]?.id !== answer?.entry))
						)
							return stop;
						// Only a completed waited spawn lacks a native follow-up carrier. Verify its
						// exact child submission and notify target. Never compete with a live or
						// reporting carrier, an archived one-shot, or an already delivered report.
						const reporters = await tx.scanTasks(
							{ conversationId: main, kind: "pi.subagents.reporter", order: "descending" },
							100,
						);
						const carrier = reporters.items.find(
							(t) => t.owner === owner.taskId && t.kind === "pi.subagents.reporter",
						);
						if (!carrier || !waitedSpawn(carrier, asking)) return stop;
						const sent = await tx.submissionByRequest(asking, `subagent:${carrier.id}:1`);
						if (
							sent?.type !== "input" ||
							sent.status !== "done" ||
							sent.entry !== childInputs[0]?.id ||
							sent.notify?.taskId !== carrier.id ||
							sent.answer <= placement.entry ||
							sent.answer >= original.answer
						)
							return stop;
						if (answer?.notify) return stop;
					}
					if (!follow) return { ...stop, text: String(placement.entry) };
					if (!answer || answer.status === "queued" || answer.status === "placed") return wait;
					if (answer.type !== "input" || answer.status !== "done" || answer.entry <= placement.entry) return stop;
					const person = inputAuthor(await tx.entry(answer.entry));
					if (person?.kind !== "person" || person.person !== link.person) return stop;
					const final = async (id: typeof original.entry) => {
						const message = (await tx.entry(id))?.model?.[0];
						return message?.role === "assistant" && message.stopReason === "stop"
							? message.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("")
							: "";
					};
					if ((await tx.doc(LiveDoc, main)).run || (nested && (await tx.doc(LiveDoc, asking)).run)) return wait;
					if (nested && !returned) {
						if (!child?.name) return stop;
						const text = await final(answer.answer);
						if (!text) return stop;
						// Atomically admit exactly once into the original conversation. Never send the child output to Telegram.
						await parent.admit(tx, {
							...inputDraft(
								{ kind: "subagent", conversation: link.conversation, name: child.name, outcome: "answered" },
								text,
								[],
							),
							requestId: resume,
							whenBusy: "followUp",
						});
						return wait;
					}
					if (!returned || returned.status === "queued" || returned.status === "placed") return wait;
					if (returned.type !== "input" || returned.status !== "done" || rootInputs[1]?.id !== returned.entry)
						return stop;
					return { ...stop, text: await final(returned.answer) };
				}, ctx);
			}
			return {
				verify: async (link, ctx) => {
					const row = await (await ctx.get(SessionRequests, { session })).read({ request: link.request }, ctx);
					if (row.type !== Ask.name || row.status !== "open") return null;
					return (await trace(link, false, ctx)).text || null;
				},
				result: (link, ctx) => trace(link, true, ctx),
			};
		},
		{ admit: (_, p) => constant(p.kind === "server" ? allow({}) : deny("Server only")) },
	);
}
