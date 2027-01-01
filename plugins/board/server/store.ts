// Everything the boards keep: a row per board, card, thread entry and file. It checks no caller: the kind and the engine
// do. Changing a card goes through `changeCard`: it reads the row, applies a pure change and writes it only if nobody
// wrote meanwhile (`rev`), so a person's edit, an agent's report and the engine's steps never undo each other.

import {
	and,
	arr,
	bool,
	type Context,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	json,
	map,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type Reference,
	SessionId,
	type Static,
	str,
	type Tx,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { AskInput } from "../../inbox/contract.ts";
import {
	AT_ONCE,
	AT_ONCE_ALL,
	BoardId,
	Card,
	CardFile,
	CardId,
	CardV1,
	CardV2,
	CardV3,
	CardV4,
	ChangeCount,
	Config,
	Desk,
	DeskV1,
	DeskV2,
	DeskV3,
	Entry,
	FIRST_STATUSES,
	NO_DESK,
	Note,
	Orchestrator,
	Run,
	Someone,
	Status,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { boardPlugin } from "../plugin.ts";
import { LEAD, withAbandoned } from "../shared/cards.ts";
import { cardResult } from "../shared/orchestrator.ts";
import { delta, notice, ownerOf, TaskEvent, ticketChange } from "./task-events.ts";

/** What a card keeps that the board's list doesn't show. */
const innerFields = {
	description: str(),
	/** The commit its branch was at when it landed. */
	landedTip: str(),
	/** The repository's shared folder: what landings queue by. */
	repo: str(),
	/** The base decided at its start. */
	base: str(),
	/** The open review request (`""`: none). */
	request: str(),
	/** Who said to land it last: pull requests and merges name them. */
	landedBy: str(),
	/** The newest answer of its session the engine has judged. */
	judged: int({ min: 0 }),
	/** Legacy field required by stored cards. Leave it unchanged. */
	reminded: bool(),
	/** Its agent stopped to wait for `blockedBy`. */
	waiting: bool(),
};
const InnerV1 = obj(innerFields);
const innerV2Fields = {
	...innerFields,
	/** Only the exact branch saved on abandonment may be resumed instead of allocating a new one. */
	saved: opt(nullable(obj({ branch: str(), tip: str() }))),
};
const InnerV2 = obj(innerV2Fields);
const innerV3Fields = {
	...innerV2Fields,
	/** Pinned before setup or agent work. Older assignments have no trustworthy baseline. */
	startTip: opt(str()),
};
const InnerV3 = obj(innerV3Fields);
const Inner = obj({
	...innerV3Fields,
	// Private promotion journal. Neither the recovery name nor the handoff body is board-readable.
	reservation: opt(nullable(str())),
	activation: opt(nullable(obj({ id: str(), text: str() }))),
});
type Inner = Static<typeof Inner>;
const FIRST_INNER: Inner = {
	description: "",
	landedTip: "",
	repo: "",
	base: "",
	request: "",
	landedBy: "",
	judged: 0,
	reminded: false,
	waiting: false,
};

export const StoredCard = obj({ board: BoardId, card: CardId, rev: int(), body: Card, inner: Inner });
export type StoredCard = Static<typeof StoredCard>;

export const StoredBoard = obj({
	board: BoardId,
	workspace: WorkspaceId,
	owner: PersonId,
	location: nullable(Location),
	config: Config,
	statuses: arr(Status),
	numbered: int(),
	/** How many of its agents work at once. */
	atOnce: int(),
	/** What the whole board is for. */
	goal: str(),
});
export type StoredBoard = Static<typeof StoredBoard>;

const StoredEntry = obj({ board: BoardId, card: CardId, id: str(), pending: bool(), entry: Entry });
export type StoredEntry = Static<typeof StoredEntry>;

/** `card` `""`: uploaded, not on a card yet. */
const StoredFile = obj({ id: str(), board: BoardId, card: str(), complete: bool(), at: EpochMs, file: CardFile });
export type StoredFile = Static<typeof StoredFile>;

/** Older boards wrote every card's state, including "" for work in progress. Only terminal states count. */
export function reported(value: string | undefined): boolean {
	return value === "done" || value === "archived" || value === "abandoned";
}

/** Card ids are UUIDs. A reserved key identifies the in-flight batch shared by all participating runs. */
const BATCH = "@batch";
const StoredRun = obj({ board: BoardId, run: str(), body: Run, told: map(str()), seq: int() });
export type StoredRun = Static<typeof StoredRun>;

export function pendingBatch(row: StoredRun): string | undefined {
	return row.told[BATCH];
}

/** Shared cards appear once even when the lead included them in more than one run. */
function resultMessage(batch: string, rows: readonly StoredRun[]) {
	const titles: string[] = [];
	const results = new Map<CardId, string>();
	for (const row of rows) {
		if (pendingBatch(row) !== batch) continue;
		titles.push(`“${row.body.title}” (${row.run})`);
		for (const id of row.body.cards) {
			const value = row.told[id];
			if (value && !reported(value)) results.set(id, value);
		}
	}
	return { batch, text: [`Results for ${titles.join(", ")}`, ...results.values()].join("\n\n") };
}

const StoredOrchestrator = obj({ board: BoardId, body: Orchestrator });
export type StoredOrchestrator = Static<typeof StoredOrchestrator>;

const StoredChanges = obj({ board: BoardId, card: CardId, body: ChangeCount });
export type StoredChanges = Static<typeof StoredChanges>;

const StoredNote = obj({ board: BoardId, card: CardId, id: str(), body: Note });
export type StoredNote = Static<typeof StoredNote>;

const StoredDesk = obj({ board: BoardId, card: CardId, body: Desk });
export type StoredDesk = Static<typeof StoredDesk>;

/** A change of a desk: what is given replaces its own. */
const DeskChange = obj({
	handed: opt(bool()),
	note: opt(str()),
	nudges: opt(int()),
	model: opt(str()),
	thinking: opt(str()),
	checks: opt(oneOf("none", "pending", "passing", "failing")),
	verdict: opt(oneOf("none", "required", "approved", "changes")),
	tries: opt(int()),
	retryAt: opt(int()),
	held: opt(bool()),
	changed: opt(str()),
	tests: opt(str()),
	ask: opt(nullable(AskInput)),
	seat: opt(nullable(SessionId)),
	named: opt(str()),
	asks: opt(int()),
	about: opt(str()),
	offered: opt(bool()),
	offeredReview: opt(str()),
	offeredBase: opt(str()),
	redone: opt(int()),
	carry: opt(oneOf("ask", "take", "leave")),
	begun: opt(bool()),
	left: opt(bool()),
});

const oneCard = { board: BoardId, card: CardId };

const routeFields = { key: SessionId, mailbox: SessionId, destination: SessionId, pending: bool(), last: str() };
const Routes = boardPlugin.table("mail-routes", { version: 1, columns: routeFields, key: ["key"] });
const Events = boardPlugin.table("task-events", {
	version: 1,
	columns: { id: str(), event: json(TaskEvent, { version: 1 }) },
	key: ["id"],
});
export const BoardStore = boardPlugin.local("store", {
	version: 10,
	params: {},
	members: {
		route: method(obj({ key: SessionId }), nullable(obj(routeFields))),
		owners: method(obj({ task: WorkspaceId }), arr(SessionId)),
		events: queries(TaskEvent, { all: obj({}) }),
		ackEvents: method(obj({ ids: arr(str()) })),
		boards: queries(StoredBoard, { all: obj({}), one: obj({ board: BoardId }) }),
		cards: queries(StoredCard, { ofBoard: obj({ board: BoardId }), all: obj({}) }),
		/** Entries on their way to an agent, oldest first. */
		outbox: queries(StoredEntry, { pending: obj({}) }),
		runs: queries(StoredRun, { ofBoard: obj({ board: BoardId }), all: obj({}) }),
		orchestrators: queries(StoredOrchestrator, { ofBoard: obj({ board: BoardId }), all: obj({}) }),

		changes: queries(StoredChanges, { ofBoard: obj({ board: BoardId }), all: obj({}) }),
		notes: queries(StoredNote, { ofBoard: obj({ board: BoardId }) }),
		desks: queries(StoredDesk, { ofBoard: obj({ board: BoardId }), all: obj({}) }),
		desk: method(obj(oneCard), Desk),
		setDesk: method(obj({ ...oneCard, change: DeskChange })),
		changesOf: method(obj(oneCard), nullable(ChangeCount)),
		setChanges: method(StoredChanges),
		notesNow: method(obj(oneCard), arr(Note)),
		putNote: method(StoredNote),
		removeNote: method(obj({ ...oneCard, id: str() })),
		sentNotes: method(obj({ ...oneCard, ids: arr(str()) })),

		orchestrator: method(obj({ board: BoardId }), Orchestrator),
		/** Changes what is given of a board's orchestrator. */
		setOrchestrator: method(
			obj({
				board: BoardId,
				session: opt(nullable(SessionId)),
				by: opt(nullable(Someone)),
				guide: opt(str()),
			}),
		),
		runsNow: method(obj({ board: BoardId }), arr(StoredRun)),
		addRun: method(StoredRun),
		prepareResults: method(
			obj({ board: BoardId, candidates: arr(CardId) }),
			nullable(obj({ batch: str(), text: str() })),
		),
		ackResults: method(obj({ board: BoardId, batch: str() })),
		/** Ends an active run; whether it was. */
		endRun: method(obj({ board: BoardId, run: str(), state: oneOf("done", "stopped") }), bool()),
		addBoard: method(
			obj({
				board: BoardId,
				workspace: WorkspaceId,
				owner: PersonId,
				location: nullable(Location),
				goal: str(),
				config: Config,
			}),
			bool(),
		),
		/** How many agents work at once over all boards. */
		limit: queries(obj({ atOnce: int() }), { all: obj({}) }),
		limitNow: method(obj({}), int()),
		setLimit: method(obj({ atOnce: int() })),
		setGoal: method(obj({ board: BoardId, goal: str() })),
		board: method(obj({ board: BoardId }), nullable(StoredBoard)),
		putBoard: method(StoredBoard),
		setAtOnce: method(obj({ board: BoardId, atOnce: int() })),
		removeBoard: method(obj({ board: BoardId }), arr(str())),

		card: method(obj(oneCard), nullable(StoredCard)),
		/** Every card of one board now. */
		cardsNow: method(obj({ board: BoardId }), arr(StoredCard)),
		/** Every card of every board now. */
		everyCard: method(obj({}), arr(StoredCard)),
		cardOfSession: method(obj({ session: SessionId }), nullable(StoredCard)),
		/** New cards, numbered in order, with their first files. */
		addCards: method(obj({ board: BoardId, cards: arr(obj({ body: Card, inner: Inner, files: arr(str()) })) })),
		/** Writes a card if it is still at `rev`, with entries and files in the same commit; whether it did. */
		putCard: method(obj({ card: StoredCard, entries: arr(Entry), files: arr(str()), entryOf: str() }), bool()),
		entries: method(obj(oneCard), arr(Entry)),
		delivered: method(obj({ ...oneCard, id: str() })),

		addFile: method(StoredFile),
		file: method(obj({ id: str() }), nullable(StoredFile)),
		files: method(obj(oneCard), arr(CardFile)),
		/** Counts `bytes` more of a file under way; `complete` ends it. */
		grewFile: method(obj({ id: str(), size: int(), complete: bool() })),
		/** Forgets files no card took since `before`; answers their ids. */
		dropLoose: method(obj({ before: EpochMs }), arr(str())),
	},
});
export type Store = Reference<typeof BoardStore>;

/** Version 1, as 0.1.0 stored it: never changed. */
const BoardsV1 = boardPlugin.table("boards", {
	version: 1,
	columns: {
		board: BoardId,
		workspace: WorkspaceId,
		owner: PersonId,
		location: json(nullable(Location), { version: 1 }),
		config: json(Config, { version: 1 }),
		statuses: json(arr(Status), { version: 1 }),
		numbered: int(),
	},
	key: ["board"],
});

const Boards = evolveTable(BoardsV1, (t) =>
	t.add("atOnce", int({ default: AT_ONCE })).add("goal", str({ default: "" })),
);

/** One row: what holds for all boards. */
const Limits = boardPlugin.table("limits", { version: 1, columns: { id: str(), atOnce: int() }, key: ["id"] });

const CardsV1 = boardPlugin.table("cards", {
	version: 1,
	columns: {
		board: BoardId,
		card: str(),
		session: str(),
		rev: int(),
		body: json(CardV1, { version: 1 }),
		inner: json(InnerV1, { version: 1 }),
	},
	key: ["board", "card"],
	indexes: { by_session: ["session", "board", "card"] },
});

const CardsV2 = evolveTable(CardsV1, (t) =>
	t.json("body", json(CardV2, { version: 2, migrate: (old) => old as Card })),
);
const CardsV3 = evolveTable(CardsV2, (t) =>
	t.json("body", json(CardV3, { version: 3, migrate: (old) => old as Card })),
);

const CardsV4 = evolveTable(CardsV3, (t) =>
	t.json("inner", json(InnerV2, { version: 2, migrate: (old) => old as Static<typeof InnerV2> })),
);
const CardsV5 = evolveTable(CardsV4, (t) =>
	t.json("body", json(CardV4, { version: 4, migrate: (old) => old as Card })),
);
const CardsV6 = evolveTable(CardsV5, (t) =>
	t.json("inner", json(InnerV3, { version: 3, migrate: (old) => old as Static<typeof InnerV3> })),
);
const CardsV7 = evolveTable(CardsV6, (t) => t.json("body", json(Card, { version: 5, migrate: (old) => old as Card })));

const Cards = evolveTable(CardsV7, (t) => t.json("inner", json(Inner, { version: 4, migrate: (old) => old as Inner })));
const Entries = boardPlugin.table("entries", {
	version: 1,
	columns: { board: BoardId, card: str(), id: str(), pending: bool(), entry: json(Entry, { version: 1 }) },
	key: ["board", "card", "id"],
	indexes: { by_pending: ["pending", "id", "board", "card"] },
});

const Files = boardPlugin.table("files", {
	version: 1,
	columns: {
		id: str(),
		board: BoardId,
		card: str(),
		complete: bool(),
		at: EpochMs,
		file: json(CardFile, { version: 1 }),
	},
	key: ["id"],
	indexes: { by_card: ["board", "card", "at", "id"], by_loose: ["card", "at", "id"] },
});

const Runs = boardPlugin.table("runs", {
	version: 1,
	columns: {
		board: BoardId,
		run: str(),
		body: json(Run, { version: 1 }),
		told: json(map(str()), { version: 1 }),
		seq: int(),
	},
	key: ["board", "run"],
});

const Orchestrators = boardPlugin.table("orchestrators", {
	version: 1,
	columns: { board: BoardId, body: json(Orchestrator, { version: 1 }) },
	key: ["board"],
});

const Changes = boardPlugin.table("changes", {
	version: 1,
	columns: { board: BoardId, card: str(), body: json(ChangeCount, { version: 1 }) },
	key: ["board", "card"],
});

const Notes = boardPlugin.table("notes", {
	version: 1,
	columns: { board: BoardId, card: str(), id: str(), body: json(Note, { version: 1 }) },
	key: ["board", "card", "id"],
});

const DesksV1 = boardPlugin.table("desks", {
	version: 1,
	columns: { board: BoardId, card: str(), body: json(DeskV1, { version: 1 }) },
	key: ["board", "card"],
});

const DesksV2 = evolveTable(DesksV1, (t) =>
	t.json("body", json(DeskV2, { version: 2, migrate: (old) => old as Desk })),
);
const DesksV3 = evolveTable(DesksV2, (t) =>
	t.json("body", json(DeskV3, { version: 3, migrate: (old) => old as Desk })),
);
const Desks = evolveTable(DesksV3, (t) => t.json("body", json(Desk, { version: 4, migrate: (old) => old as Desk })));

export const NO_ORCHESTRATOR: Orchestrator = { session: null, by: null, guide: "" };

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(BoardStore, (_params, self) => {
		const boards = self.table(Boards);
		const cards = self.table(Cards);
		const entries = self.table(Entries);
		const files = self.table(Files);
		const runs = self.table(Runs);
		const orchestrators = self.table(Orchestrators);
		const changes = self.table(Changes);
		const notes = self.table(Notes);
		const desks = self.table(Desks);
		const limits = self.table(Limits);
		const events = self.table(Events);
		const routes = self.table(Routes);
		const audience = async (tx: Tx, board: BoardId, card?: Card, previous?: Card) => {
			const owners = new Set<SessionId>();
			const add = (session?: SessionId | null) => {
				if (session) owners.add(session);
			};
			add(ownerOf(card));
			add(ownerOf(previous));
			const lead = await tx.get(desks, { board, card: LEAD });
			add(lead?.body.seat);
			add((await tx.get(orchestrators, { board }))?.body.session);
			add(card?.delegatedBy);
			add(previous?.delegatedBy);
			for await (const row of tx.rows(
				cards,
				query(Cards).where((r) => eq(r.board, board)),
			)) {
				if (!row.body.archived && (!card || row.body.blockedBy.includes(card.id))) add(ownerOf(row.body));
			}
			return [...owners];
		};
		const emit = async (
			tx: Tx,
			board: BoardId,
			data: object,
			card?: Card,
			previous?: Card,
			direct: SessionId[] = [],
			supplement = "",
		) => {
			const place = await tx.get(boards, { board });
			if (!place) return;
			const owners = await audience(tx, board, card, previous);
			if (card?.stage === "done" && previous?.stage !== "done") {
				const lead = (await tx.get(orchestrators, { board }))?.body.session;
				if (lead)
					for await (const r of tx.rows(
						runs,
						query(Runs).where((r) => eq(r.board, board)),
					))
						if (r.body.state === "active" && r.body.cards.includes(card.id)) {
							direct.push(lead);
							break;
						}
			}
			const event = notice(place.workspace, data, card?.number, owners, direct, supplement);
			tx.put(events, { id: event.id, event });
		};
		const cardRow = ({ session: _session, ...row }: { session: string } & StoredCard): StoredCard => row;
		return {
			route: ({ key }, ctx) => self.tx(async (tx) => (await tx.get(routes, { key })) ?? null, ctx),
			owners: ({ task }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(
						boards,
						query(Boards).where((r) => eq(r.workspace, task)),
					))
						return audience(tx, row.board);
					return [];
				}, ctx),
			events: self.queries(
				events,
				{ map: (r) => r.event, reads: ["event"] },
				{ all: (_args: Record<string, never>) => query(Events).orderBy((r) => r.id, "asc") },
			),
			ackEvents: ({ ids }, ctx) =>
				self.tx(async (tx) => {
					for (const id of ids) tx.delete(events, { id });
					return null;
				}, ctx),
			boards: self.queries(
				boards,
				{
					map: (row) => ({ ...row, statuses: withAbandoned(row.statuses) }),
					reads: ["board", "workspace", "owner", "location", "config", "statuses", "numbered", "atOnce", "goal"],
				},
				{
					all: (_args: Record<string, never>) => query(Boards),
					one: ({ board }: { board: BoardId }) => query(Boards).where((row) => eq(row.board, board)),
				},
			),
			cards: self.queries(
				cards,
				{
					map: ({ board, card, rev, body, inner }) => ({ board, card, rev, body, inner }),
					reads: ["board", "card", "rev", "body", "inner"],
				},
				{
					ofBoard: ({ board }: { board: BoardId }) => query(Cards).where((row) => eq(row.board, board)),
					all: (_args: Record<string, never>) => query(Cards),
				},
			),
			outbox: self.queries(
				entries,
				{ map: (row) => row, reads: ["board", "card", "id", "pending", "entry"] },
				{
					// Index by_pending.
					pending: (_args: Record<string, never>) =>
						query(Entries)
							.where((row) => eq(row.pending, true))
							.orderBy((row) => row.id, "asc"),
				},
			),

			runs: self.queries(
				runs,
				{ map: (row) => row, reads: ["board", "run", "body", "told", "seq"] },
				{
					ofBoard: ({ board }: { board: BoardId }) => query(Runs).where((row) => eq(row.board, board)),
					all: (_args: Record<string, never>) => query(Runs),
				},
			),
			orchestrators: self.queries(
				orchestrators,
				{ map: (row) => row, reads: ["board", "body"] },
				{
					ofBoard: ({ board }: { board: BoardId }) => query(Orchestrators).where((row) => eq(row.board, board)),
					all: (_args: Record<string, never>) => query(Orchestrators),
				},
			),
			changes: self.queries(
				changes,
				{ map: (row) => row, reads: ["board", "card", "body"] },
				{
					ofBoard: ({ board }: { board: BoardId }) => query(Changes).where((row) => eq(row.board, board)),
					all: (_args: Record<string, never>) => query(Changes),
				},
			),
			notes: self.queries(
				notes,
				{ map: (row) => row, reads: ["board", "card", "id", "body"] },
				{ ofBoard: ({ board }: { board: BoardId }) => query(Notes).where((row) => eq(row.board, board)) },
			),
			desks: self.queries(
				desks,
				{ map: (row) => row, reads: ["board", "card", "body"] },
				{
					ofBoard: ({ board }: { board: BoardId }) => query(Desks).where((row) => eq(row.board, board)),
					all: (_args: Record<string, never>) => query(Desks),
				},
			),
			desk: (key, ctx) =>
				self.tx(async (tx) => (await tx.get(desks, key))?.body ?? { card: key.card, ...NO_DESK }, ctx),
			setDesk: ({ board, card, change }, ctx) =>
				self.tx(async (tx) => {
					const now = (await tx.get(desks, { board, card }))?.body ?? { card, ...NO_DESK };
					const next = { ...now, ...change };
					// The same again wakes nobody.
					if (JSON.stringify(next) !== JSON.stringify(now)) {
						tx.put(desks, { board, card, body: next });
						const changed = delta(now, {
							checks: next.checks,
							verdict: next.verdict,
							note: next.note,
							carry: next.carry,
							begun: next.begun,
						});
						if (Object.keys(changed).length) {
							const ticket = (await tx.get(cards, { board, card }))?.body;
							await emit(
								tx,
								board,
								ticket ? { number: ticket.number, title: ticket.title, changed } : changed,
								ticket,
							);
						}
					}
					return null;
				}, ctx),
			changesOf: (key, ctx) => self.tx(async (tx) => (await tx.get(changes, key))?.body ?? null, ctx),
			setChanges: (row, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(changes, { board: row.board, card: row.card });
					// The same again wakes nobody.
					if (JSON.stringify(before?.body) !== JSON.stringify(row.body)) tx.put(changes, row);
					return null;
				}, ctx),
			notesNow: ({ board, card }, ctx) =>
				self.tx(async (tx) => {
					const all: Note[] = [];
					for await (const row of tx.rows(
						notes,
						query(Notes)
							.where((one) => and(eq(one.board, board), eq(one.card, card)))
							.orderBy((one) => one.id, "asc"),
					))
						all.push(row.body);
					return all;
				}, ctx),
			putNote: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(notes, row);
					return null;
				}, ctx),
			removeNote: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(notes, key);
					return null;
				}, ctx),
			sentNotes: ({ board, card, ids }, ctx) =>
				self.tx(async (tx) => {
					for (const id of ids) {
						const row = await tx.get(notes, { board, card, id });
						if (row !== undefined) tx.update(notes, { board, card, id }, { body: { ...row.body, sent: true } });
					}
					return null;
				}, ctx),
			orchestrator: ({ board }, ctx) =>
				self.tx(async (tx) => (await tx.get(orchestrators, { board }))?.body ?? NO_ORCHESTRATOR, ctx),
			setOrchestrator: ({ board, ...change }, ctx) =>
				self.tx(async (tx) => {
					const now = (await tx.get(orchestrators, { board }))?.body ?? NO_ORCHESTRATOR;
					tx.put(orchestrators, { board, body: { ...now, ...change } });
					return null;
				}, ctx),
			runsNow: ({ board }, ctx) =>
				self.tx(async (tx) => {
					const all: StoredRun[] = [];
					for await (const row of tx.rows(
						runs,
						query(Runs).where((one) => eq(one.board, board)),
					))
						all.push(row);
					return all;
				}, ctx),
			addRun: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(runs, row);
					return null;
				}, ctx),
			prepareResults: ({ board, candidates }, ctx) =>
				self.tx(async (tx) => {
					const active: StoredRun[] = [];
					for await (const row of tx.rows(
						runs,
						query(Runs).where((one) => eq(one.board, board)),
					))
						if (row.body.state === "active") active.push(row);
					// Retry the exact same batch after a crash, even if another run has since finished.
					const pending = active.map(pendingBatch).find(Boolean);
					if (pending) return resultMessage(pending, active);

					const batch = uuidv7();
					const results = new Map<CardId, string>();
					let size = 0;
					for (const card of candidates) {
						if (!active.some((row) => row.body.cards.includes(card) && !reported(row.told[card]))) continue;
						const current = await tx.get(cards, { board, card });
						if (!current) continue;
						const result = cardResult(board, current.body, (await tx.get(desks, { board, card }))?.body);
						if (!result) continue;
						if (size && size + result.length > 12000) break;
						results.set(card, result);
						size += result.length;
					}
					if (!results.size) return null;
					const prepared: StoredRun[] = [];
					for (const row of active) {
						const next = row.body.cards.filter((id) => results.has(id) && !reported(row.told[id]));
						if (!next.length) continue;
						const told = Object.fromEntries(Object.entries(row.told).filter(([, value]) => reported(value)));
						told[BATCH] = batch;
						for (const id of next) told[id] = results.get(id)!;
						const update = { told, seq: row.seq + 1 };
						tx.update(runs, { board, run: row.run }, update);
						prepared.push({ ...row, ...update });
					}
					return resultMessage(batch, prepared);
				}, ctx),
			ackResults: ({ board, batch }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(
						runs,
						query(Runs).where((one) => eq(one.board, board)),
					)) {
						if (row.body.state !== "active" || row.told[BATCH] !== batch) continue;
						const told = Object.fromEntries(
							row.body.cards.filter((id) => row.told[id]).map((id) => [id, "done"]),
						);
						const done = row.body.cards.every((id) => reported(told[id]));
						tx.update(
							runs,
							{ board, run: row.run },
							{ told, body: done ? { ...row.body, state: "done" } : row.body },
						);
					}
					return null;
				}, ctx),
			endRun: ({ board, run, state }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { board, run });
					if (row === undefined || row.body.state !== "active") return false;
					tx.update(runs, { board, run }, { body: { ...row.body, state } });
					return true;
				}, ctx),
			limit: self.queries(
				limits,
				{ map: ({ atOnce }) => ({ atOnce }), reads: ["atOnce"] },
				{ all: (_args: Record<string, never>) => query(Limits) },
			),
			limitNow: (_args, ctx) =>
				self.tx(async (tx) => (await tx.get(limits, { id: "all" }))?.atOnce ?? AT_ONCE_ALL, ctx),
			setLimit: ({ atOnce }, ctx) =>
				self.tx(async (tx) => {
					tx.put(limits, { id: "all", atOnce });
					return null;
				}, ctx),
			setGoal: ({ board, goal }, ctx) =>
				self.tx(async (tx) => {
					const old = await tx.get(boards, { board });
					if (old && old.goal !== goal) {
						tx.update(boards, { board }, { goal });
						await emit(tx, board, { spec: goal });
					}
					return null;
				}, ctx),
			addBoard: ({ board, workspace, owner, location, goal, config }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(boards, { board })) !== undefined) return true;
					for await (const row of tx.rows(boards, query(Boards))) if (row.workspace === workspace) return false;
					tx.put(boards, {
						board,
						workspace,
						owner,
						location,
						config,
						goal,
						statuses: [...FIRST_STATUSES],
						numbered: 0,
						atOnce: AT_ONCE,
					});
					return true;
				}, ctx),
			board: ({ board }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(boards, { board });
					return row === undefined ? null : { ...row, statuses: withAbandoned(row.statuses) };
				}, ctx),
			putBoard: (row, ctx) =>
				self.tx(async (tx) => {
					// Only a board that is still there, and never its numbering (`addCards` owns it), its limit (`setAtOnce`) or its goal.
					const { numbered: _numbered, atOnce: _atOnce, goal: _goal, board, ...rest } = row;
					const old = await tx.get(boards, { board });
					if (old) {
						tx.update(boards, { board }, rest);
						const changed = delta(old, { config: rest.config, statuses: rest.statuses });
						if (Object.keys(changed).length) await emit(tx, board, changed);
					}
					return null;
				}, ctx),
			setAtOnce: ({ board, atOnce }, ctx) =>
				self.tx(async (tx) => {
					const old = await tx.get(boards, { board });
					if (old && old.atOnce !== atOnce) {
						tx.update(boards, { board }, { atOnce });
						await emit(tx, board, { atOnce });
					}
					return null;
				}, ctx),
			removeBoard: ({ board }, ctx) =>
				self.tx(async (tx) => {
					const gone: string[] = [];
					for await (const row of tx.rows(
						files,
						query(Files).where((one) => eq(one.board, board)),
					))
						gone.push(row.id);
					tx.delete(boards, { board });
					tx.deleteWhere(cards, (row) => eq(row.board, board));
					tx.deleteWhere(entries, (row) => eq(row.board, board));
					tx.deleteWhere(files, (row) => eq(row.board, board));
					tx.deleteWhere(changes, (row) => eq(row.board, board));
					tx.deleteWhere(notes, (row) => eq(row.board, board));
					tx.deleteWhere(desks, (row) => eq(row.board, board));
					tx.deleteWhere(runs, (row) => eq(row.board, board));
					tx.delete(orchestrators, { board });
					return gone;
				}, ctx),

			card: ({ board, card }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(cards, { board, card });
					return row === undefined ? null : cardRow(row);
				}, ctx),
			cardsNow: ({ board }, ctx) =>
				self.tx(async (tx) => {
					const all: StoredCard[] = [];
					for await (const row of tx.rows(
						cards,
						query(Cards).where((one) => eq(one.board, board)),
					))
						all.push(cardRow(row));
					return all;
				}, ctx),
			everyCard: (_args, ctx) =>
				self.tx(async (tx) => {
					const all: StoredCard[] = [];
					for await (const row of tx.rows(cards, query(Cards))) all.push(cardRow(row));
					return all;
				}, ctx),
			cardOfSession: ({ session }, ctx) =>
				self.tx(async (tx) => {
					// Index by_session.
					let latest: StoredCard | null = null;
					for await (const row of tx.rows(
						cards,
						query(Cards).where((row) => eq(row.session, session)),
					)) {
						if (!latest || row.body.number > latest.body.number) latest = cardRow(row);
					}
					return latest;
				}, ctx),
			addCards: ({ board, cards: made }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(boards, { board });
					if (row === undefined) throw invalid("args", "kanbanestrator: no such board");
					let numbered = row.numbered;
					for (const { body, inner, files: taken } of made) {
						// Reserve a continuation in the same transaction as insertion. A concurrent
						// archive or another continuation invalidates the completed card we saw.
						if (body.session && body.createdFrom) {
							const prior = await tx.get(cards, { board, card: body.createdFrom });
							if (
								!prior ||
								prior.session !== body.session ||
								prior.body.stage !== "done" ||
								prior.body.archived ||
								prior.body.job ||
								prior.body.problem
							)
								throw invalid("args", "The completed assignment changed.");
							for await (const other of tx.rows(
								cards,
								query(Cards).where((row) => eq(row.session, body.session!)),
							)) {
								if (other.board !== board || other.body.number > prior.body.number)
									throw invalid("args", "This chat already continued.");
							}
						}
						numbered += 1;
						const mine: CardFile[] = [];
						for (const id of taken) {
							const file = await tx.get(files, { id });
							if (file === undefined || file.board !== board || file.card !== "" || !file.complete) continue;
							tx.update(files, { id }, { card: body.id });
							mine.push(file.file);
						}
						const card = withFiles({ ...body, number: numbered }, mine);
						const change = ticketChange(undefined, { body: card, inner }, []);
						if (change) await emit(tx, board, change.data, card, undefined, change.direct, change.supplement);
						tx.put(cards, { board, card: body.id, session: body.session ?? "", rev: 1, body: card, inner });
					}
					tx.update(boards, { board }, { numbered });
					return null;
				}, ctx),
			putCard: ({ card: next, entries: added, files: taken, entryOf }, ctx) =>
				self.tx(async (tx) => {
					const { board, card, rev } = next;
					const row = await tx.get(cards, { board, card });
					if (row === undefined || row.rev !== rev) return false;
					const mine: CardFile[] = [];
					for (const id of taken) {
						const file = await tx.get(files, { id });
						if (file === undefined || file.board !== board || file.card !== "" || !file.complete) continue;
						const kept = { ...file.file, entry: entryOf };
						tx.update(files, { id }, { card, file: kept });
						mine.push(kept);
					}
					const body = withFiles(next.body, mine);
					const transfer = row.body.promotion;
					if (
						transfer &&
						!body.promotion &&
						body.predecessor === transfer.source &&
						body.session &&
						body.session === transfer.destination
					) {
						for (const key of [transfer.source, body.session])
							tx.put(routes, {
								key,
								mailbox: transfer.source,
								destination: body.session,
								last: transfer.last ?? "",
								pending: true,
							});
					}
					if (row.inner.activation && !next.inner.activation && body.session && body.predecessor) {
						for (const key of [body.predecessor, body.session]) tx.update(routes, { key }, { pending: false });
					}
					const change = ticketChange(row, { body, inner: next.inner }, added);
					if (change) await emit(tx, board, change.data, body, row.body, change.direct, change.supplement);
					tx.put(cards, {
						board,
						card,
						session: next.body.session ?? "",
						rev: rev + 1,
						body,
						inner: next.inner,
					});
					for (const entry of added)
						tx.put(entries, { board, card, id: entry.id, pending: entry.delivery === "pending", entry });
					return true;
				}, ctx),
			entries: ({ board, card }, ctx) =>
				self.tx(async (tx) => {
					const all: Entry[] = [];
					for await (const row of tx.rows(
						entries,
						query(Entries)
							.where((one) => and(eq(one.board, board), eq(one.card, card)))
							.orderBy((one) => one.id, "asc"),
					))
						all.push(row.entry);
					return all;
				}, ctx),
			delivered: ({ board, card, id }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(entries, { board, card, id });
					if (row !== undefined)
						tx.update(
							entries,
							{ board, card, id },
							{ pending: false, entry: { ...row.entry, delivery: "sent" } },
						);
					return null;
				}, ctx),

			addFile: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(files, row);
					return null;
				}, ctx),
			file: ({ id }, ctx) => self.tx(async (tx) => (await tx.get(files, { id })) ?? null, ctx),
			files: ({ board, card }, ctx) =>
				self.tx(async (tx) => {
					const all: CardFile[] = [];
					// Index by_card.
					for await (const row of tx.rows(
						files,
						query(Files)
							.where((one) => and(eq(one.board, board), eq(one.card, card)))
							.orderBy((one) => one.at, "asc"),
					))
						all.push(row.file);
					return all;
				}, ctx),
			grewFile: ({ id, size, complete }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(files, { id });
					if (row !== undefined) tx.update(files, { id }, { complete, file: { ...row.file, size } });
					return null;
				}, ctx),
			dropLoose: ({ before }, ctx) =>
				self.tx(async (tx) => {
					const gone: string[] = [];
					// Index by_loose.
					for await (const row of tx.rows(
						files,
						query(Files)
							.where((one) => eq(one.card, ""))
							.orderBy((one) => one.at, "asc"),
					))
						if (row.at < before) gone.push(row.id);
					for (const id of gone) tx.delete(files, { id });
					return gone;
				}, ctx),
		};
	});
}

/** `card` with `added` counted, the newest picture among them its cover. */
function withFiles(card: Card, added: readonly CardFile[]): Card {
	if (added.length === 0) return card;
	const picture = added.findLast((file) => file.mime.startsWith("image/"));
	return { ...card, files: card.files + added.length, cover: picture?.id ?? card.cover };
}

/** A new card's inner part. */
export function firstInner(description: string): Inner {
	return { ...FIRST_INNER, description };
}

/** What a change of a card may say: its new parts, words for its thread, files it takes. */
export type Changed = {
	readonly body?: Partial<Card>;
	readonly inner?: Partial<Inner>;
	readonly entries?: readonly Entry[];
	readonly files?: readonly string[];
	/** The entry the files came with. */
	readonly entryOf?: string;
};

/**
 * Applies `change` to the card as stored now, again if someone wrote meanwhile; `undefined` from it changes nothing.
 * Answers the card as it is afterwards. `change` may throw to refuse.
 */
export async function changeCard(
	store: Pick<Store, "card" | "putCard">,
	at: { readonly board: BoardId; readonly card: CardId },
	change: (now: StoredCard) => Changed | undefined,
	ctx: Context,
): Promise<StoredCard> {
	for (;;) {
		const now = await store.card(at, ctx);
		if (now === null)
			throw invalid("args", `kanbanestrator: no card ${at.card}`, { message: messages.message("errorCard") });
		const changed = change(now);
		if (changed === undefined) return now;
		const next: StoredCard = {
			...now,
			body: { ...now.body, ...changed.body, changedAt: epochNow() },
			inner: { ...now.inner, ...changed.inner },
		};
		if (now.body.stage === "review" && next.body.stage !== "review" && !changed.body?.review) next.body.review = null;
		const added = changed.entries ?? [];
		next.body.comments += added.filter((entry) => entry.kind !== "event").length;
		const written = await store.putCard(
			{ card: next, entries: [...added], files: [...(changed.files ?? [])], entryOf: changed.entryOf ?? "" },
			ctx,
		);
		if (written) return { ...next, rev: now.rev + 1 };
	}
}
