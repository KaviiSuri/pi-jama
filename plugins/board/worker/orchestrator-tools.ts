// The tools of a board's orchestrator: runs, and judging what comes back.

import { arr, int, obj, opt, str, until, uuidv7 } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { CardId } from "../contract.ts";
import { board, CARD_FROM, FROM, LEADS, oneCard, read, shortLine, work, write } from "./access.ts";

export function run() {
	return defineTool({
		name: "run",
		description:
			`Works through subtasks towards a goal (${FROM}): queues those not started; the board starts them, a few at once, in ` +
			"the order of their column. Decisions go to Inbox. " +
			`You get results as items finish. To reuse a working session, assign checklist items with Tasks.claim before including them here. \`goal\` is what you check the results against. Answers \`{ run }\`. ${LEADS}`,
		parameters: obj({
			...board,
			title: str({ min: 1, max: 200 }),
			goal: str({ max: 10_000 }),
			cards: arr(CardId, { min: 1, max: 500 }),
		}),
		structuredOutputSchema: obj({ run: str() }),
		execute: async ({ board: id, ...args }, _api, context) =>
			answered({ run: await chord(async (ctx) => (await work(id, ctx)).startRun(args, ctx), context) }),
	});
}

export function stopRun() {
	return defineTool({
		name: "stop-run",
		description: `Stops a run (${FROM}; \`run\` is its id, from run or your active runs): nothing more of it starts. Agents at work finish their subtasks. ${LEADS}`,
		parameters: obj({ ...board, run: str({ min: 1 }) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, run: which }, _api, context) => {
			await chord(async (ctx) => {
				const runs = await until((await read(id, ctx)).runs, () => true, ctx);
				if (!runs.some((each) => each.id === which && each.state === "active"))
					throw new Error("No active run has that id.");
				await (await write(id, ctx)).stopRun({ run: which }, ctx);
			}, context);
			return answered({});
		},
	});
}

export function sendBack() {
	return defineTool({
		name: "send-back",
		description: `Sends a subtask in review back to its agent with what to change (${FROM}; ${CARD_FROM}). ${LEADS}`,
		parameters: obj({ ...oneCard, text: str({ min: 1, max: 50_000 }) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, text }, _api, context) => {
			await chord(async (ctx) => (await write(id, ctx)).requestChanges({ card: which, text }, ctx), context);
			return answered({});
		},
	});
}

export function note() {
	return defineTool({
		name: "note",
		description:
			`Leaves a comment on lines \`line\` to \`endLine\` of a subtask's file as it is in its worktree now (${FROM}; ${CARD_FROM}; ` +
			"`path` from the repository's top). People see it beside the change. It goes to the subtask's agent with your next " +
			"`send-back` or `comment` to it.",
		parameters: obj({
			...oneCard,
			path: str({ min: 1, max: 4_000 }),
			line: int({ min: 1 }),
			endLine: opt(int({ min: 1 })),
			text: str({ min: 1, max: 8_000 }),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, path, line, endLine, text }, _api, context) => {
			await chord(
				async (ctx) =>
					(await write(id, ctx)).note(
						{ card: which, id: uuidv7(), path, side: "new", line, endLine: endLine ?? line, text },
						ctx,
					),
				context,
			);
			return answered({});
		},
	});
}

export function handOver() {
	return defineTool({
		name: "hand-over",
		description: `Optionally annotate an existing Inbox decision. No hand-over is required. ${LEADS}`,
		parameters: obj({ ...oneCard, line: shortLine(120), note: opt(str({ max: 4_000 })) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, line, note }, _api, context) => {
			const said = [line.replace(/\s+/g, " ").trim(), note?.trim() ?? ""].filter((part) => part !== "").join("\n\n");
			await chord(async (ctx) => (await work(id, ctx)).handOver({ card: which, note: said }, ctx), context);
			return answered({});
		},
	});
}

export function retry() {
	return defineTool({
		name: "retry",
		description: `Gets a subtask's agent going again after it failed or stopped without a word (${FROM}; ${CARD_FROM}). Only retry after the cause is fixed. ${LEADS}`,
		parameters: obj(oneCard),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which }, _api, context) => {
			await chord(async (ctx) => (await write(id, ctx)).again({ card: which }, ctx), context);
			return answered({});
		},
	});
}

export function landFor() {
	return defineTool({
		name: "land-card",
		description: `Lands a subtask in review, on boards that let agents land (${FROM}; ${CARD_FROM}); elsewhere a person does. Pass review.id from cards as review. ${LEADS}`,
		parameters: obj({ ...oneCard, review: str() }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, review }, _api, context) => {
			await chord(async (ctx) => (await work(id, ctx)).landFor({ card: which, review }, ctx), context);
			return answered({});
		},
	});
}
