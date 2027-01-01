import {
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import type { Root } from "../../lib/option-server.ts";
import { BoardStore } from "../board/server/store.ts";
import type { TaskEvent } from "../board/server/task-events.ts";
import { endpoint } from "../board/shared/address.ts";
import { stopped } from "../board/shared/cards.ts";
import { Task, Updates } from "./contract.ts";

import { tasksPlugin } from "./plugin.ts";
import { TaskStore } from "./store.ts";
import { infoOf } from "./work.ts";

export function serveDelivery(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, tasksPlugin.id("delivery"), (self) => {
		const store = self.get(TaskStore, {}),
			boards = self.get(BoardStore, {});
		const runtime = self.registry(ServerRuntime);
		const edits = self.liveQuery(store.events.all, {}, { first: 500 });
		const tickets = self.liveQuery(boards.events.all, {}, { first: 500 });
		const queue = self.liveQuery(store.batches.all, {}, { first: 100000 });
		const waiting = self.derive(
			[edits, tickets, queue],
			([e, t, q]) => e.rows.length + t.rows.length + q.rows.length,
		);
		self.onLive(async (life) => {
			const busy = new Set<SessionId>();
			const retryAt = new Map<SessionId, number>();
			const run = <T>(fn: (root: Root) => Promise<T>) => runtime.value.host.root(fn, life);
			while (!life.abortSignal?.aborted) {
				await until(waiting, (n) => n > 0, life);
				// One short collecting window. Do not poll idle agents or replace a sequence with its last value.
				await new Promise((r) => setTimeout(r, 750));
				try {
					// Consume a common prefix: a full page in one source may hide older events than the other page's tail.
					const pages = [edits.value.rows, tickets.value.rows];
					const limit = pages
						.filter((rows) => rows.length === 500)
						.map((rows) => rows.at(-1)!.id)
						.sort()[0];
					const events: TaskEvent[] = pages
						.flat()
						.map((e) => ({ ...e, owners: [...e.owners] }))
						.filter((e) => !limit || e.id <= limit)
						.sort((a, b) => a.id.localeCompare(b.id));
					if (events.length)
						await run(async (root) => {
							const ids = events.map((e) => e.id);
							// Resolve existing tasks too, without copying project membership into subscriptions.
							const workspaces = [...new Set(events.map((event) => event.task))];
							const states = await (await root.get(Things, {})).archivedOf({ workspaces }, root);
							for (const { workspace: task, archived } of states) {
								if (archived) continue;
								const { parent, kind } = await infoOf(task, root);
								if (!parent || kind !== Task.name) continue;
								const lead = await store.lead({ project: parent }, root);
								if (lead) for (const event of events) if (event.task === task) event.owners.push(lead);
							}
							// Keep subscriptions and pending batches at their stable mailbox across promotion.
							const addresses = new Set(events.flatMap((e) => [...e.owners, ...e.direct]));
							for (const key of addresses) {
								const route = await boards.route({ key }, root);
								if (!route || route.mailbox === key) continue;
								for (const event of events) {
									event.owners = event.owners.map((s) => (s === key ? route.mailbox : s));
									event.direct = event.direct.map((s) => (s === key ? route.mailbox : s));
								}
							}
							await store.stage({ events }, root);
							await boards.ackEvents({ ids }, root);
							await store.imported({ ids }, root);
						});
				} catch (error) {
					if (!life.abortSignal?.aborted) reportError("tasks: collecting changes", error, life);
				}

				for (const { session, task, id, text } of queue.value.rows) {
					if (busy.has(session) || Date.now() < (retryAt.get(session) ?? 0)) continue;
					retryAt.delete(session);
					busy.add(session);
					void run(async (root) => {
						const route = await boards.route({ key: session }, root);
						if (route?.pending) return;
						if (route?.last === id) {
							await store.delivered({ id }, root);
							return;
						}
						const destination = route?.destination ?? session;
						// Keep the batch queued: submitting input starts a turn, possibly in the old folder.
						const card = (await boards.cardOfSession({ session: destination }, root))?.body;
						if (card && (card.job?.kind === "start" || stopped(card))) return;
						const { session: host, conversation } = endpoint(destination);
						const states = await (await root.get(Things, {})).archivedOf({ workspaces: [host, task] }, root);
						const state = states.find((r) => r.workspace === host);
						if (state?.archived) {
							retryAt.set(session, Date.now() + 30000);
							return;
						}
						const target = states.some((r) => r.workspace === task && !r.archived)
							? await infoOf(task, root)
							: null;
						if (state && target?.present && target.kind === Task.name) {
							const own = await infoOf(host, root);
							const parent = own.parent && (await infoOf(own.parent, root));
							const project = parent?.kind === Task.name ? parent.parent : own.parent;
							if (own.present && target.parent && project === target.parent) {
								await (await root.get(Updates, { session: host })).deliver(
									{ conversation, id, task, name: target.name, text },
									root,
								);
							}
						}
						await store.delivered({ id }, root);
					})
						.catch((error: unknown) => {
							retryAt.set(session, Date.now() + 10000);
							if (!life.abortSignal?.aborted) reportError(`tasks: delivering ${id}`, error, life);
						})
						.finally(() => busy.delete(session));
				}
			}
		});
	});
}
