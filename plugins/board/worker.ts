// The plugin in a session: the board's tools, what the session's agent is told of its card or its board, and the way
// words reach it.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { BoardKind } from "./contract.ts";
import { boardPlugin } from "./plugin.ts";
import { isDone, LEAD } from "./shared/cards.ts";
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
	land,
	make,
	progress,
	ready,
	start,
} from "./worker/card-tools.ts";
import { answer, handOver, landFor, note, retry, run, sendBack } from "./worker/orchestrator-tools.ts";

export default defineFacet((host, self) => {
	serveCardAgent(host);
	contribute(host, boardPlugin.id("section"), (part) => {
		const session = part.registry(WorkerRuntime).value.session;
		thingHarness(part, BoardKind, (things) => {
			const boards = things.flatMap((held) => {
				const cards = held.ref.cards;
				return cards === undefined ? [] : [cards];
			});
			const mine = (): string | undefined => {
				for (const { value } of boards) {
					const card = value.find((each) => each.session === session);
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
				prompt: [
					{ key: "subtask", render: () => mine() ?? waiting() },
					{ key: "lead", render: () => leading() },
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
			ready(),
			ask(),
			block(),
			finish(),
			land(),
			run(),
			sendBack(),
			answer(),
			landFor(),
			handOver(),
			retry(),
			note(),
		],
	});
});

const INSTRUCTIONS = `A task has a board of its own, with four stages: backlog, working, review, done. A started subtask gets a session of its own whose agent works in a git worktree on a branch; people look at what it offers and land it. A subtask in the column \`abandoned\` was given up by people: it is over, but not done, and subtasks waiting for it still wait. Leave it alone.

To split up work, make several subtasks in one create call. Say in each description everything its agent needs: it reads the subtask, not your conversation. Use blockedBy for real dependencies only (\`#1\` is the first subtask of the same call); a subtask starts from what its blockers landed. begin is \`now\`, \`when-unblocked\` or \`backlog\` (a person decides): choose \`now\` only for work you were asked to get done. The board lets only a few agents work at once and queues the rest by itself, so never wait for a place or start subtasks in portions.

On your own subtask: progress while you work, attach and ready when it can be landed, block when other subtasks must be done first, finish when there is nothing to land. Always end by one of ready, block, finish or ask.

When a skill or a person has you split a spec into tickets, issues or steps, the board is the tracker: make each one a subtask with create, what it depends on as blockedBy, in one call.`;
