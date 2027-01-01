import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { HarnessPlugins, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { address } from "./shared/address.ts";
import { nativeExtension } from "./worker/native.ts";
// The plugin in a session: the board's tools, what the session's agent is told of its card or its board, and the way
// words reach it.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { GenerationTask, hook, ToolTask, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { BoardKind } from "./contract.ts";
import { boardPlugin } from "./plugin.ts";
import { currentCard, isDone, LEAD } from "./shared/cards.ts";
import { chatSection, orchestratorSection } from "./shared/orchestrator.ts";
import { cardSection } from "./shared/prompt.ts";
import { serveCardAgent } from "./worker/card-agent.ts";
import {
	ask,
	attach,
	attachment,
	block,
	card,
	cards,
	comment,
	create,
	edit,
	finish,
	followUp,
	land,
	make,
	progress,
	ready,
	start,
	waitFor,
} from "./worker/card-tools.ts";
import { workMessages } from "./worker/context.ts";
import { handOver, landFor, note, retry, run, sendBack } from "./worker/orchestrator-tools.ts";

export default defineFacet((host, self) => {
	serveCardAgent(host);
	self.contribute(HarnessPlugins, [nativeExtension]);
	contribute(host, boardPlugin.id("section"), (part) => {
		const session = part.registry(WorkerRuntime).value.session;
		const settings = part.registry(SessionSettings);
		const owner = (id: Parameters<typeof conversationKey>[0]) => {
			const now = settings.value;
			const key = conversationKey(id);
			return now?.known && now.main === key ? session : address(session, key);
		};
		thingHarness(part, BoardKind, (things) => {
			const boards = things.flatMap((held) => {
				const cards = held.ref.cards;
				return cards === undefined ? [] : [cards];
			});
			const mine = (who = session): string | undefined => {
				for (const { value } of boards) {
					const card = currentCard(value, who);
					if (card !== undefined)
						return cardSection(
							card,
							value.filter((each) => card.blockedBy.includes(each.id) && !isDone(each)),
						);
				}
				return undefined;
			};
			/** A subtask's session that waits for its start: people may talk to it, but its work begins later. */
			const waiting = (): string | undefined => {
				for (const { ref } of things) {
					const seat = ref.desks?.value.find((desk) => desk.seat === session);
					if (seat?.card === LEAD && ref.orchestrator?.value.session !== session)
						return chatSection(ref.info?.value.goal ?? "");
					const card = seat === undefined ? undefined : ref.cards?.value.find((each) => each.id === seat.card);
					if (card !== undefined)
						return `This session belongs to the subtask “${card.title}”, which hasn't started: it begins by itself once what it waits for is done, with its own git worktree and its assignment as a message. Until then answer questions, but change no files: you are in the project's main checkout.`;
				}
				return undefined;
			};
			/** What the orchestrator goes by, in every request: its memory is the board, not the conversation. */
			const leading = (): string | undefined => {
				for (const { ref, thing } of things) {
					const { orchestrator, cards, runs, info } = ref;
					if (orchestrator?.value.session !== session || cards === undefined) continue;
					return orchestratorSection({
						board: thing,
						guide: orchestrator.value.guide,
						goal: info?.value.goal ?? "",
						runs: runs?.value ?? [],
						cards: cards.value,
						mayLand: info?.value.config.agentsLand === true,
						waits:
							ref.desks?.value.some((desk) => desk.card === LEAD && desk.seat && desk.begun !== true) === true,
					});
				}
				return undefined;
			};
			return {
				hooks: [
					hook(ToolTask, {
						beforeTool: async (call, api) => {
							if (owner(api.conversationId) !== session) {
								if (
									call.name.startsWith("kavii__board__board__") &&
									![
										"cards",
										"card",
										"attachment",
										"progress",
										"wait_for",
										"ready",
										"finish",
										"ask",
										"block",
										"follow_up",
										"land",
									].includes(call.name.split("__").at(-1)!)
								)
									return { block: "Helpers report only on their own assignment." };
								if (
									call.name.startsWith("kavii__tasks__tools__") &&
									!["list", "read", "subscribe"].includes(call.name.split("__").at(-1)!)
								)
									return { block: "Use board tools to report on your own assignment." };
							}

							if (call.name !== "pi__agent_to_agent__messages__send") return;
							const target = call.arguments.session;
							// Board delivery is the only path between participants, including nested Code Mode calls.
							for (const { ref } of things) {
								const participants = new Set([
									ref.orchestrator?.value.session,
									...(ref.cards?.value.map((c) => c.session) ?? []),
									...(ref.desks?.value.map((d) => d.seat) ?? []),
								]);
								if (
									participants.has(session) &&
									typeof target === "string" &&
									[...participants].some((id) => id === target)
								)
									return {
										block: "Use the board for this session. A refused wake is final; wait for a person.",
									};
							}
						},
					}),
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api) => {
							if (!mine(owner(api.conversationId)) && !leading()) return;
							return { messages: workMessages(messages) };
						},
					}),
				],
				prompt: [
					{
						key: "subtask",
						render: ({ conversationId }) =>
							mine(owner(conversationId)) ?? (owner(conversationId) === session ? waiting() : undefined),
					},
					{
						key: "lead",
						render: ({ conversationId }) => (owner(conversationId) === session ? leading() : undefined),
					},
				],
			};
		});
	});
	thingTools(self, BoardKind, {
		description:
			"Task boards: plan work as subtasks people and agents share, start subtasks (each gets an agent in a git worktree " +
			"of its own), and report on your own subtask.",
		instructions: INSTRUCTIONS,
		tools: ({ here }) => [
			make(here),
			cards(),
			card(),
			create(),
			edit(),
			start(),
			comment(),
			attach(),
			attachment(),
			progress(),
			waitFor(),
			ready(),
			ask(),
			block(),
			finish(),
			followUp(),
			land(),
			run(),
			sendBack(),
			landFor(),
			handOver(),
			retry(),
			note(),
		],
	});
});

const INSTRUCTIONS = `One worker can own the whole checklist. When authorized, delegate independent work on the board, not by spawning helpers yourself. The task lead hosts native helpers unless a separate session was requested. Board questions and reviews go directly to Inbox. Use wait_for for external evidence or a pause, not a review or another question.`;
