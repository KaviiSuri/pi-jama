// The agents' tools for tasks: the project's issue tracker, whatever skill or person asks for one.
import {
	agentTool,
	type Ctx,
	defineFacet,
	obj,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { beginWith } from "../../lib/option-worker.ts";
import { briefLead } from "./brief.ts";
import {
	ADD,
	ADDED,
	CLAIM,
	CLAIM_RESULT,
	CLOSE,
	COMMENT,
	EDIT,
	KeepAsTask,
	LIST,
	LISTED,
	PAGE,
	READ,
	SAVE,
	SAVED,
	SessionTasks,
	SNAPSHOT,
	START,
	STARTED,
	SUBSCRIBE,
	SWITCHES,
	TaskTools,
} from "./contract.ts";
import { endsItsTurn, handOver } from "./handover.ts";
import { tasksPlugin } from "./plugin.ts";

const nameOf = (tool: (typeof SWITCHES)[number]) => agentTool(TaskTools.name, tool);

/** Runs `fn` on the tasks of the calling session's project. */
const on = <T>(
	context: Parameters<typeof chord>[1],
	fn: (tasks: Reference<typeof SessionTasks>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> =>
	chord(async (ctx) => {
		const who = ctx.principal;
		if (who?.kind !== "worker") throw new Error("only a session's agent works with tasks here");
		return fn(await ctx.get(SessionTasks, { session: who.session }), ctx);
	}, context);

const NOTHING = obj({});

export default defineFacet((host, self) => {
	beginWith(host, tasksPlugin.id("begin"), KeepAsTask);
	briefLead(host);
	endsItsTurn(host);
	switchedTools(self, TaskTools, [
		defineTool({
			name: nameOf("save"),
			description:
				"Writes down a spec. The chat it comes from becomes the task, in place, with everything said in it; saved again, " +
				"the same task is updated. Only when a person asked for it, by words or by a skill that publishes a spec. " +
				"`separate: true` makes a task beside this chat instead: when a person wants that, or for work that isn't this " +
				"chat's. Starts nobody.",
			parameters: obj(SAVE),
			structuredOutputSchema: SAVED,
			execute: async (args, _api, context) => answered(await on(context, (tasks, ctx) => tasks.save(args, ctx))),
		}),
		defineTool({
			name: nameOf("add"),
			description:
				"Adds subtasks to a task, with what each waits for. A chat that is in no task becomes one first (`name`). Starts " +
				"nobody. Answers their numbers in order.",
			parameters: obj(ADD),
			structuredOutputSchema: ADDED,
			execute: async (args, _api, context) => answered(await on(context, (tasks, ctx) => tasks.add(args, ctx))),
		}),
		defineTool({
			name: nameOf("list"),
			description:
				"The project's open tasks and their subtasks. `ready` subtasks wait for nothing and nobody has them. " +
				"`personWroteAt` against `wroteAt` says whether a person wrote last.",
			parameters: obj(LIST),
			structuredOutputSchema: LISTED,
			replay: "safe",
			execute: async (args, _api, context) => answered(await on(context, (tasks, ctx) => tasks.list(args, ctx))),
		}),
		defineTool({
			name: nameOf("read"),
			description: "A task's spec, or a subtask's text, with its labels and comments.",
			parameters: obj(READ),
			structuredOutputSchema: PAGE,
			replay: "safe",
			execute: async (args, _api, context) => answered(await on(context, (tasks, ctx) => tasks.read(args, ctx))),
		}),
		defineTool({
			name: nameOf("edit"),
			description:
				"Changes a task or a subtask; what you leave out stays. `labels` and `blockedBy` are whole lists.",
			parameters: obj(EDIT),
			structuredOutputSchema: NOTHING,
			execute: async (args, _api, context) => {
				await on(context, (tasks, ctx) => tasks.edit(args, ctx));
				return answered({});
			},
		}),
		defineTool({
			name: nameOf("comment"),
			description: "Writes a comment on a task or a subtask. Whoever starts on it later reads it.",
			parameters: obj(COMMENT),
			structuredOutputSchema: NOTHING,
			execute: async (args, _api, context) => {
				await on(context, (tasks, ctx) => tasks.comment(args, ctx));
				return answered({});
			},
		}),
		defineTool({
			name: nameOf("subscribe"),
			description:
				"Follow a task or one subtask without claiming it. Returns current state; updates arrive on your next turn, never waking you. Set enabled:false to stop. Owners and dependencies are included automatically.",
			parameters: obj(SUBSCRIBE),
			structuredOutputSchema: SNAPSHOT,
			execute: async (args, _api, context) =>
				answered(await on(context, (tasks, ctx) => tasks.subscribe(args, ctx))),
		}),
		defineTool({
			name: nameOf("claim"),
			description:
				"Claim a checklist item or assign it to another session. Work through your active items one at a time. Only the owner or lead can transfer a claim. Pass the returned version to close.",
			parameters: obj(CLAIM),
			structuredOutputSchema: CLAIM_RESULT,
			execute: async (args, _api, context) => answered(await on(context, (tasks, ctx) => tasks.claim(args, ctx))),
		}),
		defineTool({
			name: nameOf("close"),
			description:
				"Closes a subtask that was a question or a note, or a task nobody works on (answered, or not to be done), with a last " +
				"`comment`. Work an agent did isn't closed: a person approves it.",
			parameters: obj(CLOSE),
			structuredOutputSchema: NOTHING,
			execute: async (args, _api, context) => {
				await on(context, (tasks, ctx) => tasks.close(args, ctx));
				return answered({});
			},
		}),
		defineTool({
			name: nameOf("start"),
			description:
				"Starts a task, as the person's Start button does. Call it as soon as they say start, go, do it or anything that " +
				"means it, and before you touch any code: `start({})` for the task of this chat. It gives the work git worktrees " +
				"of its own, so the main branch stays clean until they approve. Your turn ends with it: the work arrives as a " +
				"message. With `waitsFor` in the answer it starts by itself once those tasks are done. Writing a task down never " +
				"starts it.",
			parameters: obj(START),
			structuredOutputSchema: STARTED,
			execute: async (args, _api, context) => {
				const { waitsFor, alone } = await on(context, (tasks, ctx) => tasks.start(args, ctx));
				if (alone) handOver();
				return answered({ waitsFor });
			},
		}),
	]);
	switchesTools(self, TaskTools, {
		description: "Tasks: this project's issue tracker. Specs, tickets, comments, labels, what is ready.",
		names: SWITCHES,
		seed: "Task tools",
	});
});
