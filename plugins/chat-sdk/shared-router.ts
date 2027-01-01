import type { SharedMessage } from "./shared-events.ts";

// A synchronous, offline decision per event. No grants to a Pi principal,
// session lookup, model invocation, network client or outbound queue.
type Thread = {
	active: boolean;
	generation: number;
	pending: Set<string>;
	approved: Set<string>;
	seen: Set<string>;
};
export type Checkpoint = Map<string, Thread>;
export type History = { message: SharedMessage; visibleToThread: boolean };
export type Plan = {
	kind: "route";
	thread: string;
	generation: number;
	// Structured turns keep speaker IDs separate from untrusted text.
	turns: Pick<SharedMessage, "id" | "speaker" | "text">[];
};
export class OfflineRouter {
	private readonly threads: Checkpoint;

	constructor(threads: Checkpoint = new Map()) {
		this.threads = threads;
	}

	approve(thread: string, speaker: string) {
		const state = this.threads.get(thread);
		if (!state?.pending.delete(speaker)) return false;
		state.approved.add(speaker);
		return true;
	}
	revoke(thread: string, speaker: string) {
		const state = this.threads.get(thread);
		if (!state) return;
		state.pending.delete(speaker);
		if (state.approved.delete(speaker)) {
			// Invalidate outstanding plans and stop implicit follow-ups for everyone.
			state.generation++;
			state.active = false;
			state.pending.clear();
		}
	}
	current(plan: Plan) {
		const state = this.threads.get(plan.thread);
		return state?.active === true && state.generation === plan.generation;
	}
	// History is an already permission-checked, chronological prefix, never a
	// channel backlog. Recheck the exact route and each author's access.
	receive(
		m: SharedMessage,
		history: readonly History[] = [],
	): Plan | { kind: "request"; thread: string; speaker: string } | undefined {
		let state = this.threads.get(m.thread);
		if (!state) {
			// Remember pre-mention deliveries too: a retry after activation is still old chatter.
			state = { active: false, generation: 0, pending: new Set(), approved: new Set(), seen: new Set() };
			this.threads.set(m.thread, state);
		}
		if (state.seen.has(m.id)) return;
		state.seen.add(m.id);
		if (!state.active && !m.mentioned) return;
		if (!state.approved.has(m.speaker)) {
			if (state.pending.has(m.speaker)) return;
			state.pending.add(m.speaker);
			return { kind: "request", thread: m.thread, speaker: m.speaker };
		}
		const included = new Set([m.id]);
		const turns: Plan["turns"] = [];
		for (const { message, visibleToThread } of history) {
			const { thread, id, speaker, text } = message;
			if (visibleToThread !== true || thread !== m.thread || !state.approved.has(speaker) || included.has(id))
				continue;
			included.add(id);
			turns.push({ id, speaker, text });
		}
		turns.push({ id: m.id, speaker: m.speaker, text: m.text });
		state.active = true;
		return { kind: "route", thread: m.thread, generation: state.generation, turns };
	}
}
