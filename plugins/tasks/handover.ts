// A chat that starts its own task ends its turn right there. Its work comes back to it as a message, once it has a worktree;
// an agent that went on in the same turn would still be in the project's own folder. The way Pi's own `reply` tool ends one.
import { contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { defineExtension, defineTask, GenerationTask, hook, hookTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { tasksPlugin } from "./plugin.ts";

const HandedOver = defineTask<null, { phase: "done" }, { terminate: true }>({
	name: tasksPlugin.id("handed-over"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_task, runtime, context) =>
			runtime.commit(
				() => ({ status: "terminal", outcome: { status: "completed", result: { terminate: true } } }),
				context,
			),
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

let started = false;
/** Says that the agent just started the task of its own chat, to work on it alone. */
export function handOver(): void {
	started = true;
}

export function endsItsTurn(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, tasksPlugin.id("handover"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: tasksPlugin.id("handover"),
				tasks: [HandedOver],
				hooks: [
					hook(GenerationTask, {
						afterTools: async () => {
							if (!started) return undefined;
							started = false;
							return { tasks: [hookTask(HandedOver, null)] };
						},
					}),
				],
			}),
		]);
	});
}
