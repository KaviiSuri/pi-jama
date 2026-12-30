// What this plugin keeps of a task: how it was asked for, and what an issue tracker knows beside its board.
import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	json,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { BoardStore } from "../board/server/store.ts";
import { delta, notice, TaskEvent } from "../board/server/task-events.ts";
import { Comment, TaskInput, Tracked } from "./contract.ts";
import { tasksPlugin } from "./plugin.ts";

const Id = str<WorkspaceId>();
/** How a task that waits for others is to start once they are done, and for whom. */
export const Told = obj({ how: oneOf("one", "lead"), person: PersonId });
export type Told = Static<typeof Told>;
const Tasks = tasksPlugin.table("tasks", {
	version: 1,
	columns: {
		task: Id,
		tracked: json(Tracked, { version: 1 }),
		told: bool(),
		// How and for whom, where `told`.
		how: str<Told["how"]>(),
		person: str<PersonId>(),
	},
	key: ["task"],
});
/** By project. */
const Leads = tasksPlugin.table("leads", {
	version: 1,
	columns: { project: Id, session: str<SessionId>() },
	key: ["project"],
});
// Positive numbers follow one ticket; -1 follows the whole task. Zero indexes a possible
// assignment, never a grant: the board is authoritative even after a handoff.
const Follow = obj({ task: Id, subtask: int() });
const Seen = obj({ key: str(), version: str() });
const Mail = obj({ follows: arr(Follow), seen: arr(Seen) });
const Mailboxes = tasksPlugin.table("mailboxes", {
	version: 1,
	columns: { session: str<SessionId>(), mail: json(Mail, { version: 1 }) },
	key: ["session"],
});
const Events = tasksPlugin.table("task-events", {
	version: 1,
	columns: { id: str(), event: json(TaskEvent, { version: 1 }) },
	key: ["id"],
});
const Received = tasksPlugin.table("imported", { version: 1, columns: { id: str() }, key: ["id"] });
const Since = tasksPlugin.table("following-since", {
	version: 1,
	columns: { session: SessionId, task: Id, subtask: int(), id: str() },
	key: ["session", "task", "subtask"],
});
const batch = { id: str(), session: SessionId, task: Id, text: str() };
const Batch = obj(batch);
const Batches = tasksPlugin.table("deliveries", { version: 1, columns: batch, key: ["id"] });
const Row = obj({ task: Id, tracked: Tracked });
export const NOTHING: Static<typeof Tracked> = {
	labels: [],
	closed: false,
	comments: [],
	shaped: false,
	after: [],
	told: false,
};

export const TaskStore = tasksPlugin.local("store", {
	version: 4,
	params: {},
	members: {
		events: queries(TaskEvent, { all: obj({}) }),
		batches: queries(obj(batch), { all: obj({}) }),
		stage: method(obj({ events: arr(TaskEvent) })),
		imported: method(obj({ ids: arr(str()) })),
		delivered: method(obj({ id: str() })),
		mail: method(obj({ session: SessionId }), Mail),
		follow: method(obj({ session: SessionId, task: Id, subtask: int(), enabled: bool() })),
		seen: method(obj({ session: SessionId, updates: arr(Seen) })),
		one: queries(Row, { of: obj({ task: Id }) }),
		put: method(obj({ task: Id, input: TaskInput })),
		tracked: method(obj({ task: Id }), Tracked),
		queued: method(obj({ task: Id }), nullable(Told)),
		track: method(
			obj({
				task: Id,
				name: opt(str()),
				labels: opt(arr(str())),
				closed: opt(bool()),
				comment: opt(Comment),
				shaped: opt(bool()),
				after: opt(arr(Id)),
				/** `null`: it isn't to start by itself. */
				told: opt(nullable(Told)),
			}),
		),
		told: queries(obj({ task: Id, told: Told }), { all: obj({}) }),
		leads: queries(obj({ session: str<SessionId>() }), { of: obj({ project: Id }) }),
		lead: method(obj({ project: Id }), nullable(SessionId)),
		setLead: method(obj({ project: Id, session: SessionId })),
		gone: method(obj({ task: Id })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TaskStore, (_params, self) => {
		const boards = self.get(BoardStore, {});
		const rows = self.table(Tasks);
		const leads = self.table(Leads);
		const mailboxes = self.table(Mailboxes);
		const events = self.table(Events),
			batches = self.table(Batches),
			received = self.table(Received),
			since = self.table(Since);
		return {
			events: self.queries(
				events,
				{ map: (r) => r.event, reads: ["event"] },
				{ all: (_args: Record<string, never>) => query(Events).orderBy((r) => r.id, "asc") },
			),
			batches: self.queries(
				batches,
				{ map: (r) => r, reads: ["session", "id", "task", "text"] },
				{ all: (_args: Record<string, never>) => query(Batches).orderBy((r) => r.id, "asc") },
			),
			// Freeze a batch before sending: a restart after submit must retry the same id and same contents.
			stage: ({ events: incoming }, ctx) =>
				self.tx(async (tx) => {
					const groups = new Map<string, Static<typeof Batch>>();
					const watches = new Map<WorkspaceId, { session: SessionId; subtask: number; start: string }[]>();
					for await (const { session, mail } of tx.rows(mailboxes, query(Mailboxes)))
						for (const { task, subtask } of mail.follows) {
							if (subtask === 0) continue;
							const start = (await tx.get(since, { session, task, subtask }))?.id ?? "";
							const list = watches.get(task) ?? [];
							list.push({ session, subtask, start });
							watches.set(task, list);
						}
					for (const event of incoming) {
						const { task, id, number } = event;
						if (await tx.get(received, { id })) continue;
						tx.put(received, { id });
						if (!(await tx.get(rows, { task }))) continue;
						const recipients = new Set(event.owners);
						for (const w of watches.get(task) ?? [])
							if (w.start < id && (w.subtask === -1 || w.subtask === number)) recipients.add(w.session);
						for (const session of recipients) {
							const text = event.direct.includes(session) ? event.supplement : event.text;
							if (!text) continue;
							const key = `${task}:${session}`;
							const prior = groups.get(key);
							if (prior && prior.text.length + text.length < 100000) prior.text += `\n${text}`;
							else {
								if (prior) tx.put(batches, prior);
								groups.set(key, { session, task, id: uuidv7(), text });
							}
						}
					}
					for (const row of groups.values()) tx.put(batches, row);
					return null;
				}, ctx),
			imported: ({ ids }, ctx) =>
				self.tx(async (tx) => {
					for (const id of ids) {
						tx.delete(events, { id });
						tx.delete(received, { id });
					}
					return null;
				}, ctx),
			delivered: ({ id }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(batches, { id });
					return null;
				}, ctx),
			mail: ({ session }, ctx) =>
				self.tx(async (tx) => (await tx.get(mailboxes, { session }))?.mail ?? { follows: [], seen: [] }, ctx),
			follow: ({ session, task, subtask, enabled }, ctx) =>
				self.tx(async (tx) => {
					const old = (await tx.get(mailboxes, { session }))?.mail;
					const follows = (old?.follows ?? []).filter((f) => f.task !== task || f.subtask !== subtask);
					if (enabled) {
						if (!old?.follows.some((f) => f.task === task && f.subtask === subtask))
							tx.put(since, { session, task, subtask, id: uuidv7() });
						follows.push({ task, subtask });
					} else tx.delete(since, { session, task, subtask });
					tx.put(mailboxes, { session, mail: { follows, seen: old?.seen ?? [] } });
					return null;
				}, ctx),
			seen: ({ session, updates }, ctx) =>
				self.tx(async (tx) => {
					const mail = (await tx.get(mailboxes, { session }))?.mail ?? { follows: [], seen: [] };
					const keys = new Set(updates.map((u) => u.key));
					const seen = [...mail.seen.filter((s) => !keys.has(s.key)), ...updates].slice(-1000);
					tx.put(mailboxes, { session, mail: { ...mail, seen } });
					return null;
				}, ctx),
			one: self.queries(
				rows,
				{ map: ({ task, tracked }) => ({ task, tracked }), reads: ["task", "tracked"] },
				{ of: ({ task }: { task: WorkspaceId }) => query(Tasks).where((row) => eq(row.task, task)) },
			),
			put: ({ task, input }, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, {
						task,
						tracked: { ...NOTHING, labels: input.labels ?? [], shaped: input.shaped ?? false },
						told: false,
						how: "one",
						person: "" as PersonId,
					});
					return null;
				}, ctx),
			queued: ({ task }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { task });
					return row?.told ? { how: row.how, person: row.person } : null;
				}, ctx),
			tracked: ({ task }, ctx) => self.tx(async (tx) => (await tx.get(rows, { task }))?.tracked ?? NOTHING, ctx),
			track: async ({ task, name, labels, closed, comment, shaped, after, told }, ctx) => {
				const owners = await boards.owners({ task }, ctx);
				return self.tx(async (tx) => {
					const row = await tx.get(rows, { task });
					if (row === undefined) return null;
					const { tracked } = row;
					const changed = delta(tracked, {
						labels,
						closed,
						comment,
						shaped,
						after,
						told: told === undefined ? undefined : told !== null,
						name,
					});
					if (Object.keys(changed).length) {
						const event = notice(task, changed, -1, owners);
						tx.put(events, { id: event.id, event });
					}
					tx.update(
						rows,
						{ task },
						{
							tracked: {
								labels: labels ?? tracked.labels,
								closed: closed ?? tracked.closed,
								comments: comment === undefined ? tracked.comments : [...tracked.comments, comment],
								shaped: shaped ?? tracked.shaped,
								after: after ?? tracked.after,
								told: told === undefined ? tracked.told : told !== null,
							},
							...(told === undefined ? {} : told === null ? { told: false } : { ...told, told: true }),
						},
					);
					return null;
				}, ctx);
			},
			told: self.queries(
				rows,
				{ map: ({ task, how, person }) => ({ task, told: { how, person } }), reads: ["task", "how", "person"] },
				{ all: (_args: Record<string, never>) => query(Tasks).where((row) => eq(row.told, true)) },
			),
			leads: self.queries(
				leads,
				{ map: ({ session }) => ({ session }), reads: ["session"] },
				{ of: ({ project }: { project: WorkspaceId }) => query(Leads).where((row) => eq(row.project, project)) },
			),
			lead: ({ project }, ctx) => self.tx(async (tx) => (await tx.get(leads, { project }))?.session ?? null, ctx),
			setLead: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(leads, row);
					return null;
				}, ctx),
			gone: ({ task }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(rows, { task });
					return null;
				}, ctx),
		};
	});
}
