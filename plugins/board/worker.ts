import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { HarnessPlugins, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { address } from "./shared/address.ts";
import { nativeExtension } from "./worker/native.ts";
// The plugin in a session: the board's tools, what the session's agent is told of its card or its board, and the way
// words reach it.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { hook, ToolTask, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { BoardKind } from "./contract.ts";
import { boardPlugin } from "./plugin.ts";
import { currentCard, isDone, LEAD, stopped } from "./shared/cards.ts";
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
import { handOver, landFor, note, retry, run, sendBack, stopRun } from "./worker/orchestrator-tools.ts";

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
					if (card !== undefined) return `Subtask #${card.number} is queued. The board sends its assignment here.`;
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
							if (call.name === "pi__agent_to_agent__messages__send") {
								const target = call.arguments.session;
								for (const { value } of boards) {
									const card = currentCard(value, target as typeof session);
									if (card && (stopped(card) || card.rest === "paused"))
										return { block: "This subtask is paused or stopped." };
								}
							}
							// Native conversations share the lead's session principal. These operations
							// would claim its seat, transfer its assignments or act as the lead.
							const who = owner(api.conversationId);
							if (who === session) return;
							if (
								call.name === "kavii__board__board__comment" &&
								call.arguments.toAgent &&
								boards.some((b) => b.value.some((c) => c.id === call.arguments.card && c.session === who))
							)
								return { block: "Omit toAgent on your own card." };
							if (
								/^kavii__tasks__tools__(claim|close|start|save)$|^kavii__board__board__(run|stop_run|send_back|land_card|hand_over)$/.test(
									call.name,
								)
							)
								return { block: "This operation acts as the host session, not the helper conversation." };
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
			stopRun(),
			sendBack(),
			landFor(),
			handOver(),
			retry(),
			note(),
		],
	});
});

const INSTRUCTIONS = `One worker can own several items. Board runs use native helpers by default. Questions and reviews go to Inbox.`;
