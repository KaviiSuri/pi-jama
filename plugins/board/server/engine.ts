// What happens by itself, on the server for the plugin's life: the cards' jobs (start, land, watch a pull request, clean
// up, archive), delivering words to agents, following their sessions and reviews, and starting cards nothing blocks.
//
// Everything it does is written on the card first (`job`, a pending entry, a request's id), so after a restart it goes
// on from there; each job looks at what exists before it makes or removes anything. One job runs per card at a time,
// and one landing per repository.

import type { FolderPath } from "@earendil-works/pi-roam/v1";
import {
	type Context,
	type Ctx,
	contribute,
	epochNow,
	type FacetHost,
	idOf,
	isChordError,
	type PiRoamPrincipal,
	type RequestId,
	reportError,
	type SessionId,
	type Static,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, RequestOutcomeOf, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import {
	AgentConversation,
	AgentKind,
	SessionControl,
	SessionDefaultsKind,
	type SessionSummary,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import type { BoardId, Card, CardFile, CardId, Desk, Entry, Job, Problem } from "../contract.ts";
import { AT_ONCE_ALL, IMAGE_TYPES, Review, Trouble } from "../contract.ts";
import { CardAgent } from "../own.ts";
import { boardPlugin } from "../plugin.ts";
import { endpoint } from "../shared/address.ts";
import {
	activeItems,
	BOARD,
	entry,
	event,
	isAbandoned,
	LEAD,
	moved,
	needsPeople,
	problem,
	queueOf,
	sessionName,
	standsStill,
	takesPlace,
	unblocked,
} from "../shared/cards.ts";
import { withNotes } from "../shared/notes.ts";
import { assignment, handedBack } from "../shared/prompt.ts";
import { countOf, readChanges } from "./changes.ts";
import { filesBetween } from "./diff.ts";
import { FileBox } from "./files.ts";
import {
	baseBranch,
	broughtHome,
	carryOver,
	checkCheckout,
	checkoutTip,
	failingChecks,
	GitProblem,
	land,
	makeWorktree,
	matchesReview,
	mergePullRequest,
	occupied,
	offerPullRequest,
	type Place,
	preciousIgnored,
	publishIn,
	pullRequestState,
	type Repo,
	type Run,
	removeWorktree,
	repoOf,
	runCommands,
	saveWork,
	slug,
	type Unsaved,
	unsavedIn,
	workState,
	worktreePath,
} from "./git.ts";
import { runOn } from "./machine.ts";
import {
	BoardStore,
	type Changed,
	changeCard,
	pendingBatch,
	reported,
	type Store,
	type StoredBoard,
	type StoredCard,
	type StoredDesk,
	type StoredRun,
} from "./store.ts";

/** More cards and boards than a Pi holds. */
const MANY = 100_000;
/** How often sessions' states are looked at (a read from memory), and an open pull request. */
const LOOK_MS = 1_500;
const PR_MS = 60_000;
/** The same while its checks run and somebody waits for them; how long they may take, and to appear at all. */
const CHECKS_MS = 10_000;
const CHECKS_MAX_MS = 20 * 60_000;
const CHECKS_APPEAR_MS = 25_000;
/** How often red checks send a card back to its agent before a person hears of it. */
const REDONE = 2;
/**
 * A run that failed is tried again by itself: soon at first, then every half hour for long enough to outlast a plan's
 * five-hour limit. From the fourth failure on somebody is told as well.
 */
const RETRY_MS = [30_000, 120_000, 600_000];
const LATER_MS = 1_800_000;
const RETRIES = 15;
/** Tests can't wait that long: they divide these waits. */
const soon = (ms: number) => ms / Number(process.env.KANBANESTRATOR_HASTE ?? 1);
/** Uploads nobody used are forgotten after a day. */
const LOOSE_MS = 24 * 60 * 60 * 1000;

/** What an agent that waited is told. */
const UNBLOCKED =
	"Every subtask you waited for is done. Bring the base branch into yours if you need their work, then go on.";

type Root = Ctx<PiRoamPrincipal>;
type At = { readonly board: BoardId; readonly card: CardId };

// A restart must not convert an approved local landing to a push, skip checks,
// or revive an agent's permission to merge after it was revoked.
export function reviewPolicy({ publish, shape, checks, agentsLand }: StoredBoard["config"]) {
	return JSON.stringify({ publish, shape, checks, agentsLand });
}

function sameJob(row: StoredCard, now: StoredCard) {
	return (
		now.body.review?.id === row.body.review?.id &&
		now.body.job?.kind === row.body.job?.kind &&
		now.body.job?.since === row.body.job?.since &&
		now.body.stage === row.body.stage &&
		!now.body.archived
	);
}

export function serveEngine(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, boardPlugin.id("engine"), (self) => {
		const store = self.get(BoardStore, {});
		const runtime = self.registry(ServerRuntime);
		const keep = self.registry(MachineConnections);
		const cards = self.liveQuery(store.cards.all, {}, { first: MANY });
		const boards = self.liveQuery(store.boards.all, {}, { first: MANY });
		const runs = self.liveQuery(store.runs.all, {}, { first: MANY });
		const changes = self.liveQuery(store.changes.all, {}, { first: MANY });
		const desks = self.liveQuery(store.desks.all, {}, { first: MANY });
		const limit = self.liveQuery(store.limit.all, {}, { first: 1 });
		const outbox = self.liveQuery(store.outbox.pending, {}, { first: 200 });
		self.onLive(async (life) => {
			const engine = new Engine(
				(fn, ctx) => runtime.value.host.root(fn, ctx),
				() => keep.value,
				new FileBox(runtime.value.dataDir),
				(card) => changes.value.rows.some((row) => row.card === card),
				() => desks.value.rows,
				() => limit.value.rows[0]?.atOnce ?? AT_ONCE_ALL,
				life,
			);
			const follow = async <T>(
				source: { readonly value: T },
				seen: (now: T) => void,
				next: (now: T) => Promise<unknown>,
			) => {
				for (;;) {
					const now = source.value;
					seen(now);
					await next(now);
				}
			};
			try {
				await Promise.all([
					follow(
						cards,
						({ rows }) => engine.seeCards(rows),
						(seen) => until(cards, (now) => now !== seen, life),
					),
					follow(
						runs,
						({ rows }) => engine.seeRuns(rows),
						(seen) => until(runs, (now) => now !== seen, life),
					),
					follow(
						boards,
						({ rows }) => engine.seeBoards(rows),
						(seen) => until(boards, (now) => now !== seen, life),
					),
					follow(
						outbox,
						({ rows }) => engine.deliver(rows),
						(seen) => until(outbox, (now) => now !== seen, life),
					),
					engine.look(),
				]);
			} catch (error) {
				if (life.abortSignal?.aborted !== true) throw error;
			}
		});
	});
}

type AsServer = <T>(fn: (root: Root) => Promise<T>, ctx: Context) => Promise<T>;

/** A board's repository and a card's place in it, ready to use. */
type Ground = { readonly run: Run; readonly repo: Repo; readonly place: Place };

class Engine {
	readonly #asServer: AsServer;
	readonly #keep: () => MachineKeep;
	readonly #box: FileBox;
	/** Whether a card's changes were ever counted. */
	readonly #known: (card: CardId) => boolean;
	readonly #desks: () => readonly StoredDesk[];
	/** How many agents work at once over all boards. */
	readonly #limit: () => number;
	/** The places of boards that are archived: nothing of theirs moves until they are back. */
	#away: ReadonlySet<WorkspaceId> = new Set();
	/** How often in a row each lead's run failed, and when it is tried again. */
	readonly #leadTries = new Map<SessionId, { tries: number; at: number; judged: number }>();
	/** What each board's lead itself asks people, while it is open. */
	readonly #leadAsks = new Map<
		BoardId,
		{ readonly about: string; readonly stop: AbortController; readonly request: RequestId }
	>();
	/** Boards grown from a chat whose queued cards may start: the chat has no unsaved work, or it may be left out. */
	readonly #clear = new Set<BoardId>();
	readonly #life: Context;
	/** What each card's changes were last counted for, and the counting under way, one after the other. */
	readonly #counted = new Map<CardId, string>();
	#counting: Promise<void> = Promise.resolve();
	#cards: readonly StoredCard[] = [];
	#boards = new Map<BoardId, StoredBoard>();
	#runs: readonly StoredRun[] = [];
	/** The jobs under way, by card, each with what stops it. */
	readonly #jobs = new Map<string, AbortController>();
	/** The last landing asked per repository: the next waits for it. */
	readonly #landings = new Map<string, Promise<unknown>>();
	/** Pull requests being opened or watched until their checks are through. */
	readonly #offers = new Set<CardId>();
	readonly #asking = new Set<CardId>();
	readonly #promoting = new Set<CardId>();
	readonly #deliveries = new Map<string, Promise<void>>();
	readonly #reviews = new Map<string, AbortController>();
	/** Cards being written by a reaction to a change, so one change reacts once. */
	readonly #reacting = new Set<string>();
	/** Queued cards told to start whose rows don't show it yet: they count, so no place is given twice. */
	readonly #starting = new Set<string>();

	constructor(
		asServer: AsServer,
		keep: () => MachineKeep,
		box: FileBox,
		known: (card: CardId) => boolean,
		desks: () => readonly StoredDesk[],
		limit: () => number,
		life: Context,
	) {
		this.#limit = limit;
		this.#asServer = asServer;
		this.#keep = keep;
		this.#box = box;
		this.#known = known;
		this.#desks = desks;
		this.#life = life;
	}

	// ------------------------------------------------------------ what changed

	seeBoards(rows: readonly StoredBoard[]): void {
		this.#boards = new Map(rows.map((row) => [row.board, row]));
		this.#react();
	}

	seeCards(rows: readonly StoredCard[]): void {
		this.#cards = rows;
		const wanted = new Set<string>();
		for (const row of rows) {
			const { job } = row.body;
			if (job !== null) {
				wanted.add(row.card);
				if (!this.#jobs.has(row.card)) this.#begin(row, job);
			}
			if (row.inner.request !== "" && !this.#reviews.has(row.inner.request))
				this.#followReview(row, row.inner.request);
		}
		// A job a person stopped is gone from its card: what it runs ends.
		for (const [card, stop] of this.#jobs) if (!wanted.has(card)) stop.abort();
		const open = new Set(rows.map((row) => row.inner.request));
		for (const [request, stop] of this.#reviews)
			if (!open.has(request)) {
				stop.abort();
				this.#reviews.delete(request);
			}
		this.#react();
	}

	/** What is known of a board's lead, or of the chat that may become it. */
	#leadDesk(board: BoardId): Partial<Desk> {
		return this.#desks().find((row) => row.board === board && row.card === LEAD)?.body ?? {};
	}

	/** Whether nothing of a board moves now: paused, archived with its place, or gone. */
	#rests(board: BoardId): boolean {
		const row = this.#boards.get(board);
		return row === undefined || row.config.paused || this.#away.has(row.workspace);
	}

	seeRuns(rows: readonly StoredRun[]): void {
		this.#runs = rows.filter((row) => row.body.state === "active");
	}

	/** Only a lead's explicit run can wake an existing worker. Never start a session for a claim. */
	async #dispatchAssignments(root: Root) {
		const boards = new Set(this.#runs.map((r) => r.board));
		for (const board of boards) {
			if (this.#rests(board)) continue;
			const cards = this.#cards.filter((c) => c.board === board).map((c) => c.body);
			const active = activeItems(cards);
			for (const item of cards) {
				const { assignee: session, assignmentVersion: version, id: card } = item;
				if (!session || !version || version === item.dispatchedVersion || !active.has(card)) continue;
				if (!this.#runs.some((r) => r.board === board && r.body.cards.includes(card))) continue;
				const worker = cards.find((c) => c.session === session && c.stage === "working" && !c.archived);
				if (
					!worker ||
					worker.run !== "idle" ||
					worker.rest ||
					(worker.problem && worker.problem.kind !== "stalled") ||
					worker.asking ||
					worker.job
				)
					continue;
				const store = await root.get(BoardStore, {});
				const current = await store.card({ board, card }, root);
				if (
					!current ||
					current.body.assignmentVersion !== version ||
					current.body.dispatchedVersion === version ||
					current.body.stage !== "backlog" ||
					current.body.archived
				)
					continue;
				const fresh = await store.card({ board, card: worker.id }, root);
				if (
					!fresh ||
					fresh.body.rest ||
					fresh.body.asking ||
					(fresh.body.problem && fresh.body.problem.kind !== "stalled") ||
					fresh.inner.waiting ||
					fresh.body.job ||
					fresh.body.run !== "idle" ||
					fresh.body.session !== session ||
					fresh.body.stage !== "working" ||
					fresh.body.archived ||
					this.#rests(board)
				)
					continue;
				const text = `Your next checklist item is #${item.number} ${item.title} (version ${version}). Work in your current assignment. Close this item with evidence via kavii__tasks__tools__close; offer code for human review through the board.\n${current.inner.description.length <= 2000 ? current.inner.description : `Read the details with kavii__tasks__tools__read({subtask:${item.number}}).`}`;
				await (await root.get(CardAgent, { session })).say(
					{ board, author: THE_BOARD, text, pictures: [], requestId: `queue:${card}:${version}` },
					root,
				);
				await this.#change(
					{ board, card },
					({ body }) =>
						body.assignmentVersion === version ? { body: { dispatchedVersion: version } } : undefined,
					root,
				);
			}
		}
	}

	/** Decisions go directly to Inbox. Send terminal results at the next idle boundary. */
	async #tellRuns(root: Root): Promise<void> {
		await this.#dispatchAssignments(root);
		const cards = new Map(this.#cards.map((row) => [row.card, row.body]));
		const store = await root.get(BoardStore, {});
		const ready = new Map<BoardId, Set<CardId>>();
		for (const row of this.#runs) {
			const { board, run, body, told } = row;
			if (this.#rests(board)) continue;
			if (body.cards.every((id) => reported(told[id]))) {
				await store.endRun({ board, run, state: "done" }, root);
				continue;
			}
			for (const id of body.cards) {
				const card = cards.get(id);
				if (reported(told[id]) || !(pendingBatch(row) || card?.stage === "done" || card?.archived)) continue;
				const ids = ready.get(board) ?? new Set<CardId>();
				ids.add(id);
				ready.set(board, ids);
			}
			const still = standsStill(
				body,
				this.#cards.filter((r) => r.board === board).map((r) => r.body),
				this.#desks()
					.filter((r) => r.board === board)
					.map((r) => r.body),
			);
			const blocked = still.entries().next().value;
			if (blocked) {
				const [card, reason] = blocked;
				const why = `Nothing of “${body.title}” can move: ${reason}.`;
				await this.#change({ board, card }, ({ body: current }) =>
					current.problem ||
					current.rest ||
					current.asking ||
					current.job ||
					current.run === "busy" ||
					current.stage === "done"
						? undefined
						: { body: { problem: problem("stalled", why) }, entries: [event(why)] },
				);
			}
		}
		for (const [board, ids] of ready) {
			const { session } = await store.orchestrator({ board }, root);
			if (session === null) continue;
			const [state] = await (await root.get(Things, {})).archivedOf(
				{ workspaces: [endpoint(session).session] },
				root,
			);
			if (!state || state.archived) continue;
			// The card rows persist while the lead is busy. Don't steer an ongoing turn or resume a stopped lead.
			const facts = (await this.#facts([session], root)).get(session);
			if (facts?.run !== "idle" || facts.busy > 0) continue;
			const delivery = await store.prepareResults({ board, candidates: [...ids] }, root);
			if (!delivery || this.#rests(board)) continue;
			await (await root.get(CardAgent, { session })).say(
				{ board, author: THE_BOARD, text: delivery.text, pictures: [], requestId: `results:${delivery.batch}` },
				root,
			);
			await store.ackResults({ board, batch: delivery.batch }, root);
		}
	}

	/** Sets agents going again whose run failed, once their wait is over. */
	async #retry(root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		for (const { board, card, body: desk } of this.#desks()) {
			if (!desk.retryAt || desk.retryAt > Date.now() || this.#rests(board)) continue;
			const row = this.#cards.find((each) => each.card === card);
			await store.setDesk({ board, card, change: { retryAt: 0 } }, root);
			if (
				row === undefined ||
				row.body.rest ||
				row.body.stage !== "working" ||
				row.body.run !== "failed" ||
				row.body.job !== null
			)
				continue;
			const { session } = row.body;
			if (session === null) continue;
			await (await root.get(CardAgent, { session })).say(
				{ board, author: THE_BOARD, text: TRY_AGAIN, pictures: [], requestId: `retry:${card}:${desk.retryAt}` },
				root,
			);
			// At work as of now: a run that fails again at once is a new failure, not the old one still showing.
			await this.#change({ board, card }, () => ({
				body: { problem: null, run: "busy" },
			}));
		}
	}

	/** Wakes agents that waited, and starts queued cards while their boards have room. */
	#react(): void {
		const byId = new Map(this.#cards.map((row) => [row.card, row.body]));
		const rows = new Map(this.#cards.map((row) => [row.card, row]));
		const byBoard = new Map<BoardId, Card[]>();
		for (const row of this.#cards) {
			const { body, inner } = row;
			if (body.stage !== "backlog" || !body.autoStart) this.#starting.delete(row.card);
			byBoard.set(row.board, [...(byBoard.get(row.board) ?? []), body]);
			if (inner.request !== "" && !needsPeople(body)) this.#dropReview(row);
			if (!inner.waiting || body.archived || body.job !== null || body.stage !== "working") continue;
			if (!unblocked(body, byId) || this.#rests(row.board)) continue;
			this.#once(row, ({ inner: now }) =>
				now.waiting
					? { inner: { waiting: false }, entries: [entry(BOARD, "comment", UNBLOCKED, "pending")] }
					: undefined,
			);
		}
		// Every board has its own number of agents, and all of them together one more.
		let everywhere =
			this.#limit() - this.#cards.filter(({ body }) => takesPlace(body, byId) || this.#starting.has(body.id)).length;
		for (const [board, cards] of byBoard) {
			const row = this.#boards.get(board);
			if (row === undefined || this.#rests(board)) continue;
			const queue = queueOf(cards, row.statuses).filter((card) => unblocked(card, byId));
			// One started a moment ago may still show as queued here, and takes its place all the same.
			const starting = queue.filter((card) => this.#starting.has(card.id)).length;
			let room = row.atOnce - cards.filter((card) => takesPlace(card, byId)).length - starting;
			for (const card of queue) {
				if (room <= 0 || everywhere <= 0) break;
				const at = rows.get(card.id);
				if (at === undefined || this.#starting.has(card.id) || this.#reacting.has(card.id)) continue;
				const { seat: chat = null } = this.#leadDesk(board);
				if (chat !== null && card.session !== chat && !this.#clear.has(board)) continue;
				room -= 1;
				everywhere -= 1;
				this.#starting.add(card.id);
				this.#once(at, ({ body: now }) =>
					now.stage === "backlog" && now.autoStart && now.job === null && !now.archived
						? { body: { ...moved(now, row.statuses, "working"), autoStart: false, job: newJob("start") } }
						: undefined,
				);
			}
		}
	}

	/** Closes the review of a card that moved on without its answer, so nobody is asked any more. */
	#dropReview(row: StoredCard): void {
		if (this.#reacting.has(row.card)) return;
		this.#reacting.add(row.card);
		const { request } = row.inner;
		const { session } = row.body;
		void this.#asServer(async (root) => {
			// Whoever raised it takes it back: the card's agent, or the orchestrator that passed the card on.
			const store = await root.get(BoardStore, {});
			const lead = (await store.orchestrator({ board: row.board }, root)).session;
			const { seat = null } = await store.desk(keyOf(row), root);
			for (const asker of [session, seat, lead])
				if (asker !== null)
					await (await root.get(CardAgent, { session: asker }))
						.withdraw({ request: request as RequestId }, root)
						.catch(() => null);
			await changeCard(
				await root.get(BoardStore, {}),
				keyOf(row),
				(now) => (now.inner.request === request ? { inner: { request: "" } } : undefined),
				root,
			);
		}, this.#life)
			.catch((error: unknown) => this.#report("closing a review", error))
			.finally(() => this.#reacting.delete(row.card));
	}

	#once(at: At, change: (now: StoredCard) => Changed | undefined): void {
		if (this.#reacting.has(at.card)) return;
		this.#reacting.add(at.card);
		void this.#change(at, change)
			.catch((error: unknown) => {
				this.#starting.delete(at.card);
				this.#report("a subtask's change", error);
			})
			.finally(() => this.#reacting.delete(at.card));
	}

	#report(what: string, error: unknown): void {
		if (this.#life.abortSignal?.aborted !== true) reportError(`kanbanestrator: ${what}`, error, this.#life);
	}

	#change(at: At, change: (now: StoredCard) => Changed | undefined, ctx = this.#life): Promise<StoredCard> {
		return this.#asServer(async (root) => changeCard(await root.get(BoardStore, {}), keyOf(at), change, root), ctx);
	}

	// ------------------------------------------------------------ jobs

	#begin(row: StoredCard, job: Job): void {
		const stop = new AbortController();
		this.#jobs.set(row.card, stop);
		const ctx = withAbortSignal(stop.signal, this.#life);
		const at = keyOf(row);
		void this.#asServer((root) => this.#run(at, job, root), ctx)
			.catch(async (error: unknown) => {
				// The server stops: the job stays on its card. Stopped by a person: their change said so already.
				if (ctx.abortSignal?.aborted === true) return;
				if (!(error instanceof GitProblem) && !isChordError(error))
					this.#report(`${job.kind} of subtask ${row.card}`, error);
				await this.#change(at, (now) =>
					now.body.job?.kind === job.kind && now.body.job.since === job.since
						? { body: { job: null, problem: problem(job.kind, wordsOf(error)) } }
						: undefined,
				);
			})
			.catch((error: unknown) => this.#report("a job's end", error))
			.finally(() => {
				this.#jobs.delete(row.card);
				// Another job may have been written while this one ended.
				const now = this.#cards.find((each) => each.card === row.card);
				if (now !== undefined && now.body.job !== null && this.#life.abortSignal?.aborted !== true) {
					const next = now.body.job;
					if (next.since !== job.since) this.#begin(now, next);
				}
			});
	}

	async #run(at: At, { kind, since }: Job, root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		const [row, board] = await Promise.all([store.card(at, root), store.board({ board: at.board }, root)]);
		if (row === null || board === null || row.body.job?.kind !== kind || row.body.job.since !== since) return;
		switch (kind) {
			case "start":
				return this.#start(row, board, store, root);
			case "land":
				return this.#land(row, board, store, root);
			case "pr":
				return this.#watchPullRequest(row, board, store, root);
			case "cleanup":
				return this.#cleanUp(row, board, store, root);
			case "archive":
				return this.#archive(row, board, store, root);
		}
	}

	#step(store: Store, at: At, step: Job["step"], root: Root): Promise<StoredCard> {
		return changeCard(
			store,
			keyOf(at),
			(now) =>
				now.body.job === null || now.body.job.step === step
					? undefined
					: { body: { job: { ...now.body.job, step } } },
			root,
		);
	}

	/** Programs on the board's machine, in the board's repository; `undefined`: the board has no repository. */
	async #repo(board: StoredBoard, root: Root): Promise<{ run: Run; repo: Repo } | undefined> {
		if (board.location === null) return undefined;
		const things = await root.get(Things, {});
		const run = await runOn(things, this.#keep(), board.workspace, board.location.machine, root);
		const repo = await repoOf(run, board.location.folder);
		return repo === undefined ? undefined : { run, repo };
	}

	/** Where a started card works in its repository; `undefined`: it has no worktree. */
	async #ground(row: StoredCard, board: StoredBoard, root: Root): Promise<Ground | undefined> {
		if (row.body.branch === "") return undefined;
		const at = await this.#repo(board, root);
		if (at === undefined) throw new GitProblem("The board's folder is no git repository any more.");
		return { ...at, place: { path: row.body.worktree, branch: row.body.branch, base: row.inner.base } };
	}

	async #start(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		let card = row;
		const ground = await this.#repo(board, root);
		let folder = board.location;
		// The chat the task grew from takes it on: what it did so far comes along.
		const chat = card.body.session;
		if (chat !== null) await this.#idle(chat, store, at, root);
		// A session can be assigned to several successive cards, never to its own delegation.
		const parent =
			chat && card.body.createdFrom
				? await store.card({ board: at.board, card: card.body.createdFrom }, root)
				: null;
		const followUp = parent !== null && parent.body.session === chat;
		// Never re-baseline saved work or a retried assignment at the agent's latest commit.
		const pinStart = async (run: Run, path: string) => {
			if (card.inner.startTip || card.inner.saved) return;
			const startTip = await checkoutTip(run, path);
			card = await changeCard(store, at, (now) => (now.inner.startTip ? undefined : { inner: { startTip } }), root);
		};
		if (followUp) {
			// The agent chose the branch and path. Recheck after the queue and on restart, never substitute another checkout.
			if (!ground || !board.location || card.inner.repo !== ground.repo.common)
				throw new GitProblem("The previous assignment's repository changed.");
			await checkCheckout(ground.run, ground.repo, {
				path: card.body.worktree,
				branch: card.body.branch,
				base: card.inner.base,
			});
			await pinStart(ground.run, card.body.worktree);
			folder = {
				machine: board.location.machine,
				folder: `${card.body.worktree}/${ground.repo.prefix}`.replace(/\/$/, "") as FolderPath,
			};
		} else if (ground !== undefined && board.location !== null) {
			const { run, repo } = ground;
			const base = card.inner.base || (await baseBranch(run, repo, board.config.base));
			const desk = await store.desk(at, root);
			const work = chat === null ? undefined : await this.#workOf(chat, board, root);
			const there = work?.linked === true && work.branch !== "" && work.branch !== base ? work : undefined;
			if (there !== undefined && card.body.branch === "") {
				// It has a worktree and a branch of its own already.
				card = await changeCard(
					store,
					at,
					() => ({ body: { branch: there.branch, worktree: there.top }, inner: { base, repo: repo.common } }),
					root,
				);
			} else if (there === undefined && work !== undefined && work.dirty.length > 0 && desk.carry === undefined) {
				const ask = {
					question: `${unsavedWords({ ...work, ahead: 0 })}. Take that along into the task's own worktree?`.slice(
						0,
						160,
					),
					options: [TAKE_ALONG, "Leave it there"],
					recommended: 0,
					because: "This chat works in that folder.",
					more: work.dirty.join("\n").slice(0, 3_000),
				};
				await store.setDesk({ ...at, change: { carry: "ask", ask } }, root);
				await changeCard(store, at, () => ({ body: { job: null, asking: true } }), root);
				return;
			}
			if (card.body.branch === "") {
				const saved = card.inner.saved;
				const name = `${card.body.number}-${slug(card.body.title)}`;
				const location = (name: string) => ({
					path: worktreePath(repo, board.config.worktrees, name),
					branch: `subtask/${name}`,
					base,
				});
				// Card numbers repeat across boards. Only resume work this card deliberately saved.
				const place = (await occupied(run, repo, location(name)))
					? location(`${name}-${card.card}`)
					: location(name);
				if (saved) {
					const state = await workState(run, repo, { ...place, branch: saved.branch });
					if (
						card.inner.repo !== repo.common ||
						saved.branch === base ||
						state.exists ||
						!saved.tip ||
						state.tip !== saved.tip
					)
						throw new GitProblem(`Saved branch ${saved.branch} changed or is in use.`);
				}
				// Written before it is made: a restart finds what this one left.
				card = await changeCard(
					store,
					at,
					() => ({
						body: { branch: saved?.branch ?? place.branch, worktree: place.path },
						inner: { base, repo: repo.common },
					}),
					root,
				);
			}
			await this.#step(store, at, "worktree", root);
			const place = { path: card.body.worktree, branch: card.body.branch, base };
			const remote = (await publishIn(run, repo, board.config.publish)) !== "local";
			await makeWorktree(run, repo, place, remote, card.body.title, work?.head);
			await pinStart(run, place.path);
			if (work !== undefined && work.top !== place.path && desk.carry === "take") {
				await carryOver(run, work.top, place.path, `task ${at.card}`);
				await store.setDesk({ ...at, change: { carry: "leave" } }, root);
			}
			// The same folder below the worktree as the board's below the repository.
			const inside = `${place.path}/${repo.prefix}`.replace(/\/$/, "");
			folder = { machine: board.location.machine, folder: inside as FolderPath };
			if (work?.top !== place.path && row.body.worktree === "" && board.config.setup.length > 0) {
				await this.#step(store, at, "setup", root);
				const failed = await runCommands(run, inside, board.config.setup);
				if (failed !== undefined) throw new GitProblem(`Setting up the worktree failed. ${failed}`);
			}
		}

		await this.#step(store, at, "session", root);
		const things = await root.get(Things, {});
		if (chat !== null && !(await this.#seated(chat, folder, undefined, root)))
			throw new GitProblem("The assigned session is unavailable.");
		if (card.body.session === null) {
			const person = card.body.responsible?.person ?? board.owner;
			const desk = await store.desk({ board: at.board, card: at.card }, root);
			const model = desk.model === "" ? undefined : await this.#model(board.workspace, desk, root);
			const seated = await this.#seated(desk.seat ?? null, folder, model, root);
			const lead = card.body.independent ? null : (await store.orchestrator({ board: at.board }, root)).session;
			const made =
				seated ??
				(lead
					? await (await root.get(CardAgent, { session: lead })).spawn(
							{
								key: at.card,
								name: `task-${card.body.number}-${at.card.slice(-8)}`,
								location: folder ?? undefined,
								model,
							},
							root,
						)
					: sessionOf(
							(
								await makeWorkspace(
									things,
									SessionWorkspace,
									{
										workspace: board.workspace,
										name: card.body.title.slice(0, 200),
										input: {
											nameFromFirstMessage: false,
											...(folder === null
												? {}
												: { location: { kind: "folder" as const, location: folder } }),
											...(model === undefined ? {} : { model }),
										},
										by: { kind: "person", person },
									},
									root,
								)
							).workspace,
						));
			card = await changeCard(store, at, () => ({ body: { session: made, run: "idle" } }), root);
			await store.setDesk(
				{ ...at, change: { seat: null, ...(seated === null ? { named: card.body.title } : {}) } },
				root,
			);
		}
		const session = card.body.session;
		if (session === null) return;
		const [entries, files, all] = await Promise.all([
			store.entries(at, root),
			store.files(at, root),
			store.cardsNow({ board: at.board }, root),
		]);
		const text = assignment({
			board: at.board,
			card: card.body,
			description: card.inner.description,
			entries,
			files,
			before: all.filter((each) => card.body.blockedBy.includes(each.card)).map((each) => each.body),
			project: card.body.branch === "" ? undefined : ground?.repo.top,
			hasFolder: board.location !== null,
		});
		const agent = await root.get(CardAgent, { session });
		await agent.say(
			{
				board: at.board,
				author: THE_BOARD,
				text,
				pictures: picturesOf(files),
				requestId: `assignment:${at.card}`,
			},
			root,
		);
		await changeCard(
			store,
			at,
			() => ({ body: { job: null, problem: null, run: "busy" }, entries: [event("Work started.")] }),
			root,
		);
	}

	/** A session's agent, its main conversation and where that works. */
	async #agentOf(target: SessionId, root: Root) {
		const { session, conversation } = endpoint(target);
		const list = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, (now) => now.rows.length > 0, root)).rows;
		const thing = row === undefined ? undefined : idOf(AgentKind, row);
		if (thing === undefined) return undefined;
		const agent = await root.get(AgentKind.contract, { workspace: session, thing });
		const configure = withTicks(agent, "configure");
		const main = conversation ?? (await until(agent.main, (key) => key !== null, root));
		if (configure === undefined || main === null) return undefined;
		const { rows } = await until(agent.settings, () => true, root);
		const own = rows.find((each) => each.conversation === main)?.location;
		return { agent, configure, main, location: own ?? (await until(agent.location, () => true, root)) };
	}

	/** Puts a card's waiting session to work: in its folder, with its model. `null`: it has none any more. */
	async #seated(
		session: SessionId | null,
		folder: StoredBoard["location"],
		model: ModelChoice | undefined,
		root: Root,
	): Promise<SessionId | null> {
		if (session === null) return null;
		const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [endpoint(session).session] }, root);
		if (state === undefined || state.archived) return null;
		const agent = await this.#agentOf(session, root);
		if (agent === undefined) return null;
		const { configure, main } = agent;
		if (folder !== null) await configure.moveLocation({ conversation: main, location: folder }, root);
		if (model !== undefined) {
			await configure.setModel({ model }, root);
			await configure.setModel({ conversation: main, model }, root);
		}
		return session;
	}

	/**
	 * Reserve sessions for queued starts and pre-start failures, never passive backlog items.
	 */
	async #seats(root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		const things = await root.get(Things, {});
		const byId = new Map(this.#cards.map((row) => [row.card, row.body]));
		const desks = new Map(this.#desks().map((row) => [row.card, row.body]));
		for (const { board: id, card, body, inner } of this.#cards) {
			const board = this.#boards.get(id);
			if (board === undefined || this.#away.has(board.workspace) || body.archived || body.worker !== "agent")
				continue;
			const at = { board: id, card };
			const name = sessionName(body, byId);
			let desk = desks.get(card);
			// One that failed before it had a session needs one too: that is where people are asked.
			const waits =
				!body.assignee &&
				body.session === null &&
				body.job === null &&
				(body.problem !== null || (body.stage === "backlog" && body.autoStart));
			if (waits && !desk?.seat) {
				if (!body.independent && (await store.orchestrator({ board: id }, root)).session) continue;
				desk = await store.desk(at, root);
				if (!desk.seat) {
					const person = body.responsible?.person ?? board.owner;
					const { workspace } = await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: board.workspace,
							name,
							input: {
								nameFromFirstMessage: false,
								...(board.location === null
									? {}
									: { location: { kind: "folder" as const, location: board.location } }),
							},
							by: { kind: "person", person },
						},
						root,
					);
					await store.setDesk({ ...at, change: { seat: sessionOf(workspace), named: name } }, root);
				}
				continue;
			}
			// Given up before it began: its place in the sidebar goes with it.
			if (body.stage === "done" && inner.request === "" && desk?.seat) {
				await this.#archiveSession(desk.seat, board.workspace, root).catch(() => undefined);
				await store.setDesk({ ...at, change: { seat: null } }, root);
				continue;
			}
			const session = body.session ?? desk?.seat ?? null;
			if (
				session === null ||
				endpoint(session).conversation ||
				body.stage === "done" ||
				(desk?.named ?? "") === name
			)
				continue;
			const rename = withTicks(await root.get(Workspace, { workspace: session }), "rename");
			await rename?.setName({ name }, root).catch(() => undefined);
			await store.setDesk({ ...at, change: { named: name } }, root);
		}
	}

	/** Calls a chat that leads subtasks “Lead”, once; one a person gave a name of their own keeps it. */
	async #nameLeads(root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		for (const [board, row] of this.#boards) {
			const { seat: chat, named } = this.#leadDesk(board);
			if (!chat || named !== undefined || this.#away.has(row.workspace)) continue;
			if ((await store.orchestrator({ board }, root)).session !== chat) continue;
			const place = await root.get(Workspace, { workspace: chat });
			const { name } = await until(place.info, () => true, root);
			const main = (await this.#agentOf(chat, root))?.main;
			if (main === undefined) continue;
			// Pi names a chat after its first message, and the auto-title plugin gives it a better name later.
			const talk = withTicks(await root.get(AgentConversation, { session: chat, conversation: main }), "read");
			const { items } = (await talk?.entries({ limit: 10, order: "ascending" }, root)) ?? { items: [] };
			type Part = { readonly type: string; readonly text?: string };
			type Shown = {
				readonly model?: readonly { readonly role: string; readonly content: string | readonly Part[] }[];
			};
			const [first] = (items as readonly Shown[])
				.flatMap((entry) => (entry.model ?? []).filter((message) => message.role === "user"))
				.map(({ content }) =>
					(typeof content === "string" ? [content] : content.map((part) => part.text ?? ""))
						.filter((text) => !text.startsWith("<sender"))
						.join(" ")
						.replace(/\s+/g, " ")
						.trim(),
				);
			const native = first !== undefined && name !== "" && first.startsWith(name.replace(/…$/, "").trim());
			const automatic = native || (await (await root.get(CardAgent, { session: chat })).titled({}, root)) === name;
			if (automatic) await withTicks(place, "rename")?.setName({ name: "Lead" }, root);
			await store.setDesk({ board, card: LEAD, change: { named: automatic ? "Lead" : name } }, root);
		}
	}

	/** Raises a request in a session, as its agent would. */
	async #raise(session: SessionId, type: string, input: unknown, key: string, root: Root): Promise<RequestId> {
		return (await root.get(CardAgent, { session })).raise({ type, input, key }, root);
	}

	/**
	 * Sees to it that whatever needs people is an open request of theirs, in Pi's Inbox: offered work, questions and
	 * failures. One whose matter changed since is taken back and asked anew.
	 */
	#askPeople(): void {
		// Each request retries independently. A disconnected agent may not even reject its call.
		for (const { board: id, card, body } of this.#cards) {
			const board = this.#boards.get(id);
			if (
				!board ||
				this.#away.has(board.workspace) ||
				body.promotion ||
				!needsPeople(body) ||
				this.#reacting.has(card) ||
				this.#asking.has(card)
			)
				continue;
			this.#asking.add(card);
			void this.#asServer((root) => this.#askOne(board, card, root), this.#life)
				.catch((error: unknown) => this.#report(`Inbox for subtask ${card}`, error))
				.finally(() => this.#asking.delete(card));
		}
	}

	async #askOne(board: StoredBoard, card: CardId, root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		const at = { board: board.board, card };
		const row = await store.card(at, root);
		const desk = await store.desk(at, root);
		if (row === null || !needsPeople(row.body)) return;
		const asked = askOf(row, desk, board);
		if (row.inner.request !== "") {
			if (asked === undefined || (desk.about ?? "") !== asked.about) this.#dropReview(row);
			return;
		}
		const session = row.body.session ?? desk.seat ?? (await store.orchestrator({ board: board.board }, root)).session;
		if (asked === undefined || session === null) return;
		if (
			asked.type === Review.name &&
			row.body.branch &&
			(!row.body.review?.tip || row.body.review.policy !== reviewPolicy(board.config))
		) {
			await this.#stale(row, board, store, root);
			return;
		}
		// Work for a pull request: people see it with its checks, so those come first.
		if (
			asked.type === Review.name &&
			board.config.publish === "pr" &&
			row.body.branch !== "" &&
			desk.offeredReview !== row.body.review?.id
		) {
			this.#offer(row);
			return;
		}
		const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [endpoint(session).session] }, root);
		if (!state || state.archived) return;
		const asks = (desk.asks ?? 0) + 1;
		const request = await this.#raise(
			session,
			asked.type,
			asked.input,
			`${card}:${asks}:${row.body.review?.id ?? ""}`,
			root,
		);
		await store.setDesk({ ...at, change: { asks, about: asked.about } }, root);
		const stored = await this.#change(at, (now) =>
			now.inner.request === "" && needsPeople(now.body) && askOf(now, desk, board)?.about === asked.about
				? { inner: { request } }
				: undefined,
		);
		if (stored.inner.request !== request) await (await root.get(CardAgent, { session })).withdraw({ request }, root);
	}

	/** Opens a card's pull request, or brings it up to date, and waits for its checks. Red ones go back to its agent. */
	#offer(row: StoredCard): void {
		if (this.#offers.has(row.card)) return;
		this.#offers.add(row.card);
		const at = keyOf(row);
		void this.#asServer(async (root) => {
			const store = await root.get(BoardStore, {});
			const board = await store.board({ board: at.board }, root);
			const ground = board === null ? undefined : await this.#ground(row, board, root);
			if (board === null || ground === undefined) return;
			const { run, repo, place } = ground;
			if ((await publishIn(run, repo, board.config.publish)) !== "pr") {
				await store.setDesk(
					{ ...at, change: { offered: true, offeredReview: row.body.review?.id, offeredBase: "" } },
					root,
				);
				return;
			}
			const reviewed = row.body.review?.tip ?? "";
			const guard = () => this.#guard(row, board, store, root);
			if (!reviewed || repo.common !== row.inner.repo || !(await matchesReview(run, place, reviewed)))
				return this.#stale(row, board, store, root);
			const answer = await offerPullRequest(run, place, {
				reviewed,
				guard,
				title: row.body.title,
				body: row.body.summary,
			});
			await guard();
			if ("error" in answer) {
				await store.setDesk(
					{
						...at,
						change: { offered: true, offeredReview: row.body.review?.id, offeredBase: "", checks: "none" },
					},
					root,
				);
				await this.#change(at, () => ({ entries: [event(answer.error)] }));
				return;
			}
			await this.#change(at, (now) =>
				now.body.review?.id !== row.body.review?.id
					? undefined
					: {
							body: { pr: answer.url },
							entries: now.body.pr === answer.url ? [] : [event(`Opened ${answer.url}`)],
						},
			);
			const began = Date.now();
			let { checks, verdict } = await pullRequestState(run, repo, answer.url);
			for (;;) {
				const waited = Date.now() - began;
				const appearing = checks === "none" && waited < soon(CHECKS_APPEAR_MS);
				if (!(checks === "pending" || appearing) || waited > CHECKS_MAX_MS) break;
				await store.setDesk({ ...at, change: { checks, verdict } }, root);
				await sleep(soon(CHECKS_MS), root);
				// Sent back or settled meanwhile.
				await guard();
				({ checks, verdict } = await pullRequestState(run, repo, answer.url));
			}
			await guard();
			const status = await pullRequestState(run, repo, answer.url);
			if (
				!status.baseOid ||
				status.head !== reviewed ||
				status.base !== place.base ||
				status.branch !== place.branch ||
				!(await matchesReview(run, place, reviewed))
			)
				return this.#stale(row, board, store, root);
			const redone = (await store.desk(at, root)).redone ?? 0;
			if (checks === "failing" && redone < REDONE) {
				const failed = await failingChecks(run, repo, answer.url);
				await store.setDesk(
					{ ...at, change: { checks, verdict, redone: redone + 1, handed: false, note: "" } },
					root,
				);
				await this.#change(at, (now) =>
					now.body.review?.id !== row.body.review?.id || now.body.stage !== "review" || now.body.job !== null
						? undefined
						: {
								body: { ...moved(now.body, board.statuses, "working"), problem: null },
								entries: [entry(BOARD, "comment", handedBack("checks", place.base, failed), "pending")],
							},
				);
				return;
			}
			await store.setDesk(
				{
					...at,
					change: {
						offered: true,
						offeredReview: row.body.review?.id,
						offeredBase: status.baseOid,
						checks,
						verdict,
					},
				},
				root,
			);
		}, this.#life)
			.catch(async (error: unknown) => {
				if (this.#life.abortSignal?.aborted === true) return;
				// People are asked all the same: approving says what is wrong.
				await this.#asServer(
					async (root) =>
						(await root.get(BoardStore, {})).setDesk(
							{ ...at, change: { offered: true, offeredReview: row.body.review?.id, offeredBase: "" } },
							root,
						),
					this.#life,
				);
				await this.#change(at, () => ({ entries: [event(wordsOf(error))] }));
			})
			.catch((error: unknown) => this.#report("a pull request", error))
			.finally(() => this.#offers.delete(row.card));
	}

	/** Looks after the leads themselves: retry genuine failures, never idle sessions. */
	async #leads(root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		for (const [board, row] of this.#boards) {
			if (this.#rests(board)) continue;
			const { session } = await store.orchestrator({ board }, root);
			if (session === null) continue;
			const facts = (await this.#facts([session], root)).get(session);
			if (facts === undefined || facts.busy > 0) continue;
			const say = async (text: string, key: string) =>
				void (await (
					await root.get(CardAgent, { session })
				).say({ board, author: THE_BOARD, text, pictures: [], requestId: `lead:${session}:${key}` }, root));
			const tried = this.#leadTries.get(session);
			if (facts.run === "failed") {
				const [state] = await (await root.get(Things, {})).archivedOf(
					{ workspaces: [endpoint(session).session] },
					root,
				);
				if (!state || state.archived) continue;
				if (tried === undefined || tried.judged !== facts.answeredAt) {
					// Without a model every try fails alike.
					const tries = facts.reason === "no_model" ? RETRY_MS.length : (tried?.tries ?? 0);
					const wait = RETRY_MS[tries] ?? 0;
					this.#leadTries.set(session, { tries, at: Date.now() + soon(wait), judged: facts.answeredAt });
					continue;
				}
				if (tried.tries < RETRY_MS.length) {
					if (Date.now() < tried.at) continue;
					const tries = tried.tries + 1;
					this.#leadTries.set(session, {
						tries,
						at: Date.now() + soon(RETRY_MS[tries] ?? 0),
						judged: facts.answeredAt,
					});
					await say(TRY_AGAIN, `again:${facts.answeredAt}:${tries}:${Date.now()}`);
					continue;
				}
				await this.#leadAsk(row, session, "failed", failure(facts.reason), root);
				continue;
			}
			if (facts.run !== "idle") continue;
			this.#leadTries.delete(session);
		}
	}

	/**
	 * Before subtasks of a task that grew from a chat start: what that chat did and nobody landed isn't in what they
	 * start from. Then a person says whether they go without it; saved meanwhile, they start by themselves.
	 */
	async #unsaved(root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		for (const [board, row] of this.#boards) {
			const { seat: chat = null, left, about } = this.#leadDesk(board);
			if (chat === null || this.#rests(board)) continue;
			const cards = this.#cards.filter((each) => each.board === board).map((each) => each.body);
			const byId = new Map(cards.map((card) => [card.id, card]));
			const next = queueOf(cards, row.statuses).some((card) => card.session !== chat && unblocked(card, byId));
			if (!next) this.#clear.delete(board);
			if (!next || this.#clear.has(board)) continue;
			const work = left === true ? undefined : await this.#workOf(chat, row, root).catch(() => undefined);
			const ask = (line: string, more = "") =>
				this.#leadAsk(row, chat, "unsaved", line, root, { options: [LEAVE_OUT], again: false, more });
			if (work !== undefined && (work.dirty.length > 0 || work.ahead > 0)) {
				await ask(`${unsavedWords(work)}: the subtasks would start without that.`, work.dirty.join("\n"));
				continue;
			}
			if (about === "unsaved") {
				await ask("Saved meanwhile.");
				const request = this.#leadAsks.get(board)?.request;
				if (request !== undefined)
					await (await root.get(CardAgent, { session: chat })).withdraw({ request }, root).catch(() => null);
				await store.setDesk({ board, card: LEAD, change: { about: "" } }, root);
			}
			this.#clear.add(board);
			this.#react();
		}
	}

	/** What `session` has where it works that the board's base doesn't. */
	async #workOf(session: SessionId, board: StoredBoard, root: Root): Promise<Unsaved | undefined> {
		const ground = await this.#repo(board, root);
		const at = (await this.#agentOf(session, root))?.location;
		if (ground === undefined || !at || at.machine !== board.location?.machine) return undefined;
		const { run, repo } = ground;
		const base = await baseBranch(run, repo, board.config.base);
		const remote = (await publishIn(run, repo, board.config.publish)) !== "local";
		const landed = this.#cards.flatMap(({ body, inner }) =>
			body.landed?.base === base && inner.repo === repo.common
				? [{ tip: inner.landedTip, commit: body.landed.commit }]
				: [],
		);
		return unsavedIn(run, repo, at.folder, base, remote, landed);
	}

	/** Asks people about a lead that can't go on, once per matter; their answer goes to it. */
	async #leadAsk(
		row: StoredBoard,
		session: SessionId,
		about: string,
		line: string,
		root: Root,
		more: Partial<Static<typeof Trouble.input>> = {},
	): Promise<void> {
		const { board } = row;
		const open = this.#leadAsks.get(board);
		if (open?.about === about) return;
		const input: Static<typeof Trouble.input> = {
			...NOTHING_ASKED,
			board,
			card: "",
			place: row.workspace,
			title: "Lead",
			line: line.slice(0, 200),
			again: true,
			words: true,
			...more,
		};
		const store = await root.get(BoardStore, {});
		const desk = await store.desk({ board, card: LEAD }, root);
		// One still open from before a restart is the same request; one that was settled is asked anew.
		const asks = (desk.asks ?? 0) + (desk.about === about ? 0 : 1);
		const request = await this.#raise(session, Trouble.name, input, `lead:${asks}`, root);
		await store.setDesk({ board, card: LEAD, change: { asks, about } }, root);
		// A failed raise must not suppress the next attempt. Lead checks run serially.
		open?.stop.abort();
		const stop = new AbortController();
		this.#leadAsks.set(board, { about, stop, request });
		let declined = false;
		void this.#asServer(
			async (server) => {
				const ref = await server.get(RequestOutcomeOf, { request });
				const outcome = await until(ref.outcome, (now) => now.kind !== "open", server);
				// Declined: left as it is, and not asked again.
				declined = outcome.kind === "declined";
				if (declined) return;
				const again = await server.get(BoardStore, {});
				await again.setDesk({ board, card: LEAD, change: { about: "" } }, server);
				if (outcome.kind !== "resolved") return;
				const answer = outcome.result as Static<typeof Trouble.answer>;
				const who = outcome.answers[0];
				this.#leadTries.delete(session);
				if (!answer.again && answer.text === LEAVE_OUT) {
					await again.setDesk({ board, card: LEAD, change: { left: true } }, server);
					return;
				}
				await (await server.get(CardAgent, { session })).say(
					{
						board,
						author:
							answer.again || who === undefined
								? THE_BOARD
								: { kind: "person", person: who.person, name: who.name ?? "Someone" },
						text: answer.again ? TRY_AGAIN : answer.text,
						pictures: [],
						requestId: `lead:${request}`,
					},
					server,
				);
			},
			withAbortSignal(stop.signal, this.#life),
		)
			.catch((error: unknown) => {
				if (stop.signal.aborted !== true) this.#report("a lead's request", error);
			})
			.finally(() => {
				if (this.#leadAsks.get(board)?.stop === stop && !declined) this.#leadAsks.delete(board);
			});
	}

	/** The model a card names, from the provider the project's sessions use. */
	async #model(workspace: WorkspaceId, desk: Desk, root: Root) {
		const list = await root.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "" });
		const [row] = (await until(list.list, (now) => now.rows.length > 0, root)).rows;
		const thing = row === undefined ? undefined : idOf(SessionDefaultsKind, row);
		if (thing === undefined) return undefined;
		const read = withTicks(await root.get(SessionDefaultsKind.contract, { workspace, thing }), "read");
		const usual = read === undefined ? null : (await until(read.defaults, () => true, root)).model;
		if (usual === null) return undefined;
		return {
			...usual,
			model: desk.model as typeof usual.model,
			...(desk.thinking === "" ? {} : { thinking: desk.thinking as typeof usual.thinking }),
		};
	}

	async #guard(row: StoredCard, board: StoredBoard, store: Store, root: Root) {
		root.abortSignal?.throwIfAborted();
		const now = await store.card(keyOf(row), root);
		const current = await store.board({ board: row.board }, root);
		if (
			!now ||
			!current ||
			!sameJob(row, now) ||
			now.body.branch !== row.body.branch ||
			now.body.worktree !== row.body.worktree ||
			now.inner.base !== row.inner.base ||
			current.config.paused ||
			JSON.stringify(current.location) !== JSON.stringify(board.location) ||
			reviewPolicy(current.config) !== reviewPolicy(board.config) ||
			(row.body.review && row.body.review.policy !== reviewPolicy(current.config))
		)
			throw new GitProblem("The assignment or publication settings changed. Request fresh review.");
	}

	async #stale(row: StoredCard, board: StoredBoard, store: Store, root: Root) {
		await changeCard(
			store,
			keyOf(row),
			(now) =>
				!sameJob(row, now)
					? undefined
					: {
							body: { ...moved(now.body, board.statuses, "working"), job: null, problem: null, review: null },
							entries: [
								entry(
									BOARD,
									"comment",
									row.body.review?.finishOnly
										? "Could not verify a no-change finish. Preserve edits and check the assignment against its starting commit. Do not publish inherited work."
										: "The reviewed revision or checkout changed. Preserve edits, verify the current work, and offer it for fresh review with ready.",
									"pending",
								),
							],
						},
			root,
		);
	}

	async #land(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		if (row.body.branch && row.body.review?.policy !== reviewPolicy(board.config))
			return this.#stale(row, board, store, root);
		await this.#idle(row.body.session, store, at, root);
		const ground = await this.#ground(row, board, root);
		await this.#guard(row, board, store, root);
		if (ground === undefined) return this.#landed(row, store, "", "", "", root);
		// One landing per repository: each lands on what the one before left.
		const before = this.#landings.get(ground.repo.common) ?? Promise.resolve();
		let release = () => {};
		const mine = new Promise<void>((resolve) => {
			release = resolve;
		});
		this.#landings.set(
			ground.repo.common,
			before.then(() => mine),
		);
		try {
			await Promise.race([before, aborted(root)]);
			root.abortSignal?.throwIfAborted();
			const guard = () => this.#guard(row, board, store, root);
			await guard();
			if (!row.body.review?.tip || ground.repo.common !== row.inner.repo)
				return this.#stale(row, board, store, root);
			const answer = await land(ground.run, ground.repo, ground.place, {
				guard,
				reviewed: row.body.review.tip,
				finishOnly: row.body.review.finishOnly,
				startTip: row.inner.startTip,
				pr: row.body.pr,
				shape: board.config.shape,
				publish: await publishIn(ground.run, ground.repo, board.config.publish),
				checks: board.config.checks,
				title: row.body.title,
				body: row.body.summary,
				step: async (step) => void (await this.#step(store, at, step, root)),
			});
			switch (answer.kind) {
				case "landed": {
					const files = await filesBetween(ground.run, ground.repo.top, answer.from, answer.commit).catch(
						() => undefined,
					);
					if (files !== undefined)
						await store.setChanges({ board: at.board, card: at.card, body: countOf(at.card, files) }, root);
					return await this.#landed(row, store, answer.commit, answer.tip, answer.note ?? "", root);
				}
				case "nothing":
					return await this.#landed(row, store, "", answer.tip, "", root);
				case "pr":
					await changeCard(
						store,
						at,
						(now) =>
							!sameJob(row, now)
								? undefined
								: {
										body: { pr: answer.url, job: { ...newJob("pr"), step: "waiting" } },
										inner: { landedTip: answer.tip },
										entries: now.body.pr === answer.url ? [] : [event(`Opened ${answer.url}`)],
									},
						root,
					);
					return;
				case "agent":
					if (answer.why === "dirty") return await this.#stale(row, board, store, root);
					await changeCard(
						store,
						at,
						(now) =>
							!sameJob(row, now)
								? undefined
								: {
										body: { ...moved(now.body, board.statuses, "working"), job: null, problem: null },
										entries: [
											entry(
												BOARD,
												"comment",
												handedBack(answer.why, ground.place.base, answer.text),
												"pending",
											),
										],
									},
						root,
					);
					return;
				case "person":
					throw new GitProblem(answer.text);
			}
		} finally {
			release();
		}
	}

	/** Writes that a card is done (`commit` `""`: it had nothing to land), then cleans up. */
	async #landed(row: StoredCard, store: Store, commit: string, tip: string, note: string, root: Root): Promise<void> {
		const board = await store.board({ board: row.board }, root);
		if (board === null) return;
		await changeCard(
			store,
			keyOf(row),
			(now) =>
				!sameJob(row, now)
					? undefined
					: {
							body: {
								...moved(now.body, board.statuses, "done"),
								landed: commit === "" ? null : { commit, base: now.inner.base, at: epochNow(), note },
								job: newJob("cleanup"),
								problem: null,
								progress: "",
								run: "idle",
								asking: false,
							},
							inner: { landedTip: tip, waiting: false },
							entries: [
								event(
									commit === ""
										? "Done."
										: `Landed in ${now.inner.base} as ${commit.slice(0, 10)}.${now.inner.landedBy === "" ? "" : ` Approved by ${now.inner.landedBy}.`}`,
								),
							],
						},
			root,
		);
	}

	async #watchPullRequest(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		if (row.body.review?.policy !== reviewPolicy(board.config)) return this.#stale(row, board, store, root);
		const ground = await this.#ground(row, board, root);
		if (ground === undefined) return;
		const { run, repo, place } = ground;
		// Whoever approved it here approved the merge: it happens as soon as its checks allow it.
		const began = Date.now();
		for (;;) {
			const { state, commit, checks, verdict, head, base, baseOid, branch } = await pullRequestState(
				run,
				repo,
				row.body.pr,
			);
			await this.#guard(row, board, store, root);
			if (
				!head ||
				head !== row.body.review?.tip ||
				head !== row.inner.landedTip ||
				base !== place.base ||
				branch !== place.branch ||
				repo.common !== row.inner.repo ||
				!(await matchesReview(run, place, head))
			)
				return this.#stale(row, board, store, root);
			await store.setDesk({ board: row.board, card: row.card, change: { checks, verdict } }, root);
			if (state === "MERGED") {
				const note = await broughtHome(run, repo, place, commit, head);
				return this.#landed(row, store, commit, row.inner.landedTip, note, root);
			}
			if (state === "OPEN") {
				const offer = await store.desk(keyOf(row), root);
				// Legacy offers have no base. An empty base on a new PR means GitHub never confirmed the offer.
				if (
					offer.offeredReview === row.body.review?.id &&
					offer.offeredBase !== undefined &&
					(!offer.offeredBase || offer.offeredBase !== baseOid)
				)
					return this.#stale(row, board, store, root);
				if (checks === "failing") {
					const failed = await failingChecks(run, repo, row.body.pr);
					await changeCard(
						store,
						keyOf(row),
						(now) =>
							!sameJob(row, now)
								? undefined
								: {
										body: { ...moved(now.body, board.statuses, "working"), job: null, problem: null },
										entries: [entry(BOARD, "comment", handedBack("checks", place.base, failed), "pending")],
									},
						root,
					);
					return;
				}
				// Checks of a push just made take a moment to appear.
				const settled = checks === "passing" || (checks === "none" && Date.now() - began > soon(CHECKS_APPEAR_MS));
				if (settled && verdict !== "changes" && verdict !== "required") {
					await this.#step(store, keyOf(row), "publishing", root);
					await this.#guard(row, board, store, root);
					if (!(await matchesReview(run, place, head))) return this.#stale(row, board, store, root);
					const refused = await mergePullRequest(run, repo, row.body.pr, board.config.shape, row.inner.landedTip);
					if (refused !== undefined) throw new GitProblem(refused);
					continue;
				}
				await sleep(soon(checks === "pending" || !settled ? CHECKS_MS : PR_MS), root);
				continue;
			}
			if (state === "CLOSED")
				throw new GitProblem(
					"The pull request was closed without merging. Land the subtask again to open a new one, or archive it.",
				);
			await sleep(PR_MS, root);
		}
	}

	async #cleanUp(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		const abandoned = isAbandoned(row.body);
		if (abandoned && row.body.session !== null) {
			const { session } = row.body;
			await (await root.get(SessionControl, { session: endpoint(session).session }))
				.stop({ conversation: endpoint(session).conversation }, root)
				.catch(() => undefined);
			// Nobody needs to answer it any more.
			await (await root.get(CardAgent, { session })).dropQuestions({}, root).catch(() => null);
		}
		// A completed review is immutable, but its live chat still owns the checkout.
		// Don't switch, clean or delete anything here, even if someone edited it after approval.
		if (!abandoned && row.body.session && !board.config.archiveSessions && row.body.worktree && row.body.branch) {
			await changeCard(
				store,
				at,
				() => ({
					body: { job: null, problem: null, branch: "", worktree: "" },
				}),
				root,
			);
			return;
		}
		let left = "";
		let saved: StoredCard["inner"]["saved"] = null;
		await this.#idle(row.body.session, store, at, root);
		const ground = await this.#ground(row, board, root);
		if (ground !== undefined) {
			const { run, repo, place } = ground;
			// Finishing research did not publish any inherited commits. Keep their branch if needed.
			const research = !abandoned && row.body.review?.finishOnly;
			const state = await workState(run, repo, place, research ? "" : row.inner.landedTip);
			if (state.dirty.length > 0 && !abandoned)
				throw new GitProblem(`The worktree still has changes that didn't land:\n${state.dirty.join("\n")}`);
			if (state.exists && row.body.job?.work !== "discard") {
				const precious = await preciousIgnored(run, repo, place);
				if (precious.length > 0)
					throw new GitProblem(
						`Removing the worktree would delete files git ignores, which differ from the project's:\n${precious.join("\n")}\nCopy what you need from ${place.path}.`,
					);
			}
			await this.#step(store, at, "removing", root);
			if (row.body.session !== null && board.location !== null)
				await this.#moveSession(row.body.session, place.path, board.location, root);
			if (abandoned) {
				// Work given up isn't work thrown away: it stays on its branch, and going on with the card finds it there.
				const work = state.dirty.length > 0 || state.ahead > 0;
				if (state.dirty.length > 0) await saveWork(run, place);
				await removeWorktree(run, repo, place, { tip: state.tip, keepBranch: work });
				if (work) {
					saved = { branch: place.branch, tip: (await workState(run, repo, place)).tip };
					left = `Its work is on the branch ${place.branch}.`;
				}
			} else {
				const keepBranch = !!research && state.ahead > 0;
				await removeWorktree(run, repo, place, { tip: row.inner.landedTip, keepBranch });
				if (keepBranch) left = `Inherited commits remain on the branch ${place.branch}.`;
			}
		}
		if (board.config.archiveSessions && row.body.session !== null)
			await this.#archiveSession(row.body.session, board.workspace, root);
		await changeCard(
			store,
			at,
			() => ({
				body: { job: null, problem: null, branch: "", worktree: "" },
				inner: { saved },
				entries: left === "" ? [] : [event(left)],
			}),
			root,
		);
	}

	async #archive(row: StoredCard, board: StoredBoard, store: Store, root: Root): Promise<void> {
		const at = keyOf(row);
		// Archiving an old review must not stop or archive its successor's chat.
		const chat = row.body.session;
		const session = chat && (await store.cardOfSession({ session: chat }, root))?.card === row.card ? chat : null;
		if (session !== null) {
			await (await root.get(SessionControl, { session: endpoint(session).session }))
				.stop({ conversation: endpoint(session).conversation }, root)
				.catch(() => undefined);
			await this.#idle(session, store, at, root);
		}
		const ground = await this.#ground(row, board, root);
		let left = "";
		if (ground !== undefined) {
			const { run, repo, place } = ground;
			const work = row.body.job?.work;
			const state = await workState(run, repo, place, row.inner.landedTip);
			if ((state.dirty.length > 0 || state.ahead > 0) && work === undefined) {
				const what = [
					...(state.ahead > 0 ? [`${state.ahead} commit${state.ahead === 1 ? "" : "s"}`] : []),
					...(state.dirty.length > 0
						? [`${state.dirty.length} uncommitted file${state.dirty.length === 1 ? "" : "s"}`]
						: []),
				].join(" and ");
				throw new GitProblem(`This subtask has work that never landed: ${what} on ${place.branch}.`);
			}
			await this.#step(store, at, "removing", root);
			if (work === "keep" && state.dirty.length > 0) await saveWork(run, place);
			if (session !== null && board.location !== null)
				await this.#moveSession(session, place.path, board.location, root);
			const keepBranch = work === "keep";
			await removeWorktree(run, repo, place, { tip: state.tip, force: work === "discard", keepBranch });
			if (keepBranch) left = ` Its work is on the branch ${place.branch}.`;
			else if (work === "discard" && state.tip !== "") left = ` Its last commit was ${state.tip}.`;
		}
		if (session !== null) await this.#archiveSession(session, board.workspace, root);
		await changeCard(
			store,
			at,
			() => ({
				body: { archived: true, job: null, problem: null, worktree: "", branch: "", asking: false, progress: "" },
				inner: { waiting: false, request: "" },
				entries: [event(`Archived.${left}`)],
			}),
			root,
		);
	}

	// ------------------------------------------------------------ sessions

	/** Waits until the session's agents work no more. */
	async #idle(session: SessionId | null, store: Store, at: At, root: Root): Promise<void> {
		if (session === null) return;
		for (;;) {
			const facts = await this.#facts([session], root);
			const target = endpoint(session);
			if (target.conversation) {
				const live = await (await root.get(SessionControl, { session: target.session })).answer(
					{ conversation: target.conversation },
					root,
				);
				if (live.state === "idle") return;
			} else if ((facts.get(session)?.busy ?? 0) === 0) return;
			await this.#step(store, at, "waiting", root);
			await sleep(LOOK_MS, root);
		}
	}

	async #facts(sessions: readonly SessionId[], root: Root): Promise<Map<SessionId, SessionSummary>> {
		const things = await root.get(Things, {});
		const rows = await things.factsOf({ rows: [...new Set(sessions.map((s) => endpoint(s).session))] }, root);
		// The sessions plugin publishes its rows' summaries in this shape.
		const result = new Map<SessionId, SessionSummary>(
			rows.flatMap(({ row, summary }) => (summary === null ? [] : [[row as SessionId, summary as SessionSummary]])),
		);
		for (const target of sessions) {
			const { conversation } = endpoint(target);
			if (!conversation) continue;
			const own = await this.#agentOf(target, root);
			if (!own) continue;
			const sub = (await until(own.agent.subagents, () => true, root)).rows.find(
				(r) => r.conversation === conversation,
			);
			if (!sub) continue;
			result.set(target, {
				main: conversation,
				answeredAt: sub.lastActivityAt,
				run: sub.run.kind,
				busy: sub.run.kind === "busy" ? 1 : 0,
				...(sub.run.kind === "failed" ? { reason: sub.run.reason } : {}),
			});
		}
		return result;
	}

	/** Moves whoever of `session` works in `from` to the board's folder. */
	async #moveSession(
		session: SessionId,
		from: string,
		to: NonNullable<StoredBoard["location"]>,
		root: Root,
	): Promise<void> {
		const { conversation } = endpoint(session);
		if (conversation) {
			const agent = await this.#agentOf(session, root);
			if (agent) await agent.configure.moveLocation({ conversation, location: to }, root);
			return;
		}
		const things = await root.get(Things, {});
		const [state] = await things.archivedOf({ workspaces: [endpoint(session).session] }, root);
		if (state === undefined || state.archived) return;
		const list = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, (now) => now.rows.length > 0, root)).rows;
		const thing = row === undefined ? undefined : idOf(AgentKind, row);
		if (thing === undefined) return;
		const agent = await root.get(AgentKind.contract, { workspace: session, thing });
		const configure = withTicks(agent, "configure");
		if (configure === undefined) return;
		const main = conversation ?? (await until(agent.main, (key) => key !== null, root));
		if (main === null) return;
		const inside = (folder: string) => folder === from || folder.startsWith(`${from}/`);
		const settings = await until(agent.settings, () => true, root);
		for (const setting of settings.rows)
			if (setting.conversation !== main && setting.location && inside(setting.location.folder))
				await configure.moveLocation({ conversation: setting.conversation, location: null }, root);
		await configure.moveLocation({ conversation: main, location: to }, root);
	}

	async #archiveSession(session: SessionId, parent: WorkspaceId, root: Root): Promise<void> {
		if (endpoint(session).conversation) {
			await (await root.get(CardAgent, { session })).retire({}, root);
			return;
		}
		const move = withTicks(await root.get(Workspace, { workspace: parent }), "move");
		await move?.archiveWorkspace({ workspace: session, archived: true }, root);
	}

	/** Follows the cards' sessions: running or not, asking or not, and agents that stop without a word. */
	async look(): Promise<never> {
		let swept = 0;
		for (;;) {
			try {
				await this.#asServer((root) => this.#look(root), this.#life);
				await this.#asServer((root) => this.#tellRuns(root), this.#life);
				await this.#asServer((root) => this.#retry(root), this.#life);
				await this.#asServer((root) => this.#seats(root), this.#life);
				await this.#asServer((root) => this.#nameLeads(root), this.#life);
				await this.#asServer((root) => this.#leads(root), this.#life);
				await this.#asServer((root) => this.#unsaved(root), this.#life);
				if (Date.now() - swept > 60 * 60 * 1000) {
					swept = Date.now();
					await this.#asServer(async (root) => {
						const store = await root.get(BoardStore, {});
						const before = (Date.now() - LOOSE_MS) as ReturnType<typeof epochNow>;
						await this.#box.remove(await store.dropLoose({ before }, root));
					}, this.#life);
				}
			} catch (error) {
				this.#report("following sessions", error);
			}
			await sleep(LOOK_MS, this.#life);
		}
	}

	/**
	 * Counts what cards changed: each time their agent stops, and once for landed ones counted never. Reading a
	 * worktree takes git a moment, so it is one card after the other and nothing waits for it.
	 */
	#count(): void {
		for (const { board, card, body, inner } of this.#cards) {
			if (body.archived || body.job !== null) continue;
			const landed = body.stage === "done" ? body.landed : null;
			if (landed !== null ? this.#known(card) : body.branch === "" || body.stage === "done") continue;
			if (body.run === "busy" && this.#counted.has(card)) continue;
			const now = `${body.run}:${inner.judged}:${body.stage}`;
			if (this.#counted.get(card) === now) continue;
			this.#counted.set(card, now);
			this.#counting = this.#counting
				.then(() =>
					this.#asServer(async (root) => {
						const store = await root.get(BoardStore, {});
						const [row, at] = await Promise.all([
							store.card({ board, card }, root),
							store.board({ board }, root),
						]);
						if (row !== null && at !== null)
							await readChanges(store, await root.get(Things, {}), this.#keep(), row, at, root);
					}, this.#life),
				)
				// Shown when someone opens the changes: a count that fails is no news by itself.
				.catch(() => undefined);
		}
	}

	/** Which boards' places are archived: read again and again, as nothing tells the engine. */
	async #whereabouts(root: Root): Promise<void> {
		const places = [...new Set([...this.#boards.values()].map((row) => row.workspace))];
		if (places.length === 0) return;
		const states = await (await root.get(Things, {})).archivedOf({ workspaces: places }, root);
		const live = new Set(states.filter((state) => !state.archived).map((state) => state.workspace));
		const away = places.filter((place) => !live.has(place));
		if (away.length === this.#away.size && away.every((place) => this.#away.has(place))) return;
		this.#away = new Set(away);
		this.#react();
	}

	// Promotion is a durable reservation, not a copy-and-delete. No checkout is
	// recreated. A private session is allocated only after the source stops using tools.
	async #promote(row: StoredCard, root: Root) {
		const at = keyOf(row),
			board = this.#boards.get(row.board),
			store = await root.get(BoardStore, {});
		const reservation = row.body.promotion;
		if (!board || !reservation) return;
		const { source } = reservation;
		const token = row.inner.reservation;
		if (!token) throw Error("Missing promotion journal");
		const old = await root.get(CardAgent, { session: source });
		if (row.body.session !== source) throw Error("Assignment changed");
		await this.#deliveries.get(row.card);
		const helper = await this.#agentOf(source, root);
		if (!helper) throw Error("Helper unavailable");
		const folder = helper.location?.folder;
		if (
			row.body.worktree &&
			(!folder || !(folder === row.body.worktree || folder.startsWith(`${row.body.worktree}/`)))
		)
			throw Error("Restore the assigned checkout to resume promotion.");
		const frozen = await old.freeze({}, root);
		if (!frozen) {
			await changeCard(
				store,
				at,
				({ inner }) =>
					inner.reservation === token
						? {
								body: { promotion: null },
								inner: { reservation: null },
								entries: [event("Promotion refused: the helper is busy, archived, or restricted.")],
							}
						: undefined,
				root,
			);
			return;
		}
		const parent = await root.get(Workspace, { workspace: board.workspace });
		const name = `Promotion ${token}`;
		let destination = reservation.destination;
		if (!destination) {
			const children = await until(parent.children, () => true, root);
			const found = children.rows.find((c) => c.kind === SessionWorkspace.name && c.name === name);
			const choice = (await until(helper.agent.settings, () => true, root)).rows.find(
				(r) => r.conversation === helper.main,
			);
			const location = helper.location;
			destination = sessionOf(
				found?.workspace ??
					(
						await makeWorkspace(
							await root.get(Things, {}),
							SessionWorkspace,
							{
								workspace: board.workspace,
								name,
								input: {
									shared: false,
									nameFromFirstMessage: false,
									...(choice?.model ? { model: choice.model } : {}),
									...(location ? { location: { kind: "folder", location } } : {}),
								},
								by: { kind: "person", person: board.owner },
							},
							root,
						)
					).workspace,
			);
			await changeCard(
				store,
				at,
				({ inner }) =>
					inner.reservation === token
						? { body: { promotion: { ...reservation, destination, last: frozen.last } } }
						: undefined,
				root,
			);
		}
		const next = await this.#agentOf(destination, root);
		if (
			!next ||
			next.location?.machine !== helper.location?.machine ||
			next.location?.folder !== helper.location?.folder
		)
			throw Error("Successor checkout mismatch");
		await this.#privateSession(destination, board, root);
		const rename = withTicks(await root.get(Workspace, { workspace: destination }), "rename");
		await rename?.setName({ name: row.body.title.slice(0, 200) }, root);
		// Idempotent assignment, with the source frozen until the owner and mailbox
		// route commit together. Never copy raw tool results or the system prompt.
		const text = `You are the agent for this subtask. Linked successor of ${source}. The board retains the original transcript. Continue in the existing checkout, keeping all edits. Use the board to report.\n${row.body.title}\n${row.inner.description.slice(0, 16000)}\nRecent conversation (context only):\n${frozen.history}`;
		await old.retire({}, root);
		const switched = await changeCard(
			store,
			at,
			({ body, inner }) =>
				inner.reservation === token && body.session === source
					? {
							body: {
								session: destination,
								predecessor: source,
								promotion: null,
								problem: null,
								rest: null,
								run: "busy",
							},
							inner: { judged: 0, reservation: null, activation: { id: token, text } },
							entries: [event("Promoted to an independent session. The original helper transcript is linked.")],
						}
					: undefined,
			root,
		);
		await this.#activate(switched, board, root);
	}

	async #privateSession(session: SessionId, board: StoredBoard, root: Root) {
		const info = await until((await root.get(Workspace, { workspace: session })).info, () => true, root);
		if (!info.present || !info.private || info.parent !== board.workspace || info.kind !== SessionWorkspace.name)
			throw Error("Successor must be private in the same task");
	}

	// The new owner must already be authoritative when its very first tool runs.
	// A crash after admission replays the same request id and never starts a second turn.
	async #activate(row: StoredCard, board: StoredBoard, root: Root) {
		const { activation } = row.inner;
		const { session } = row.body;
		if (!activation || !session) return;
		await this.#privateSession(session, board, root);
		await (await root.get(CardAgent, { session })).say(
			{
				board: row.board,
				author: THE_BOARD,
				text: activation.text,
				pictures: [],
				requestId: `promotion:${activation.id}`,
			},
			root,
		);
		const at = keyOf(row);
		await changeCard(
			await root.get(BoardStore, {}),
			at,
			({ inner }) => (inner.activation?.id === activation.id ? { inner: { activation: null } } : undefined),
			root,
		);
		this.deliver([{ ...at, id: activation.id }]);
	}

	async #look(root: Root): Promise<void> {
		await this.#whereabouts(root);
		for (const row of this.#cards) {
			const board = this.#boards.get(row.board);
			if (
				!board ||
				this.#rests(row.board) ||
				(!row.body.promotion && !row.inner.activation) ||
				this.#promoting.has(row.card)
			)
				continue;
			// A disconnected worker must not stall other cards, reviews or retries.
			this.#promoting.add(row.card);
			void this.#asServer(
				(ctx) => (row.inner.activation ? this.#activate(row, board, ctx) : this.#promote(row, ctx)),
				this.#life,
			)
				.catch((error: unknown) => {
					if (row.inner.activation) {
						this.#report("resuming promotion", error);
						return;
					}
					const message = String(error).slice(0, 300);
					this.#once(row, ({ body }) =>
						body.promotion && body.promotion.error !== message
							? { body: { promotion: { ...body.promotion, error: message } } }
							: undefined,
					);
				})
				.finally(() => this.#promoting.delete(row.card));
		}
		this.#askPeople();
		this.#count();
		const rows = this.#cards.filter(
			(row) => row.body.session !== null && !row.body.archived && row.body.stage !== "done",
		);
		if (rows.length === 0) return;
		const facts = await this.#facts(
			rows.map((row) => row.body.session!),
			root,
		);
		for (const row of rows) {
			const now = facts.get(row.body.session!);
			if (now === undefined || row.body.promotion || row.inner.activation) continue;
			if (this.#away.has(this.#boards.get(row.board)?.workspace ?? ("" as WorkspaceId))) continue;
			// Asked before it began: only a person's answer moves it on, whatever its chat does meanwhile.
			if (this.#desks().some((desk) => desk.card === row.card && desk.body.carry === "ask")) continue;
			const run = now.busy > 0 ? "busy" : now.run;
			const answered = now.answeredAt > row.inner.judged;
			const { body } = row;
			if (run === "busy") {
				// A follow-up may be informational or about another assignment. Only an
				// explicit answer or card action resolves a question, handoff or problem.
				if (body.run !== run) this.#once(row, () => ({ body: { run } }));
				continue;
			}
			// While a job runs, its end decides what comes next: judged right after it, never on what was before.
			if (body.job !== null) continue;
			// An open question stays until its answer starts a run: no need to wake the session to ask again.
			if (body.run === run && !answered) continue;
			if (this.#reacting.has(row.card)) continue;
			await this.#judge(row, run, now, root).catch((error: unknown) =>
				this.#report(`subtask ${row.card}'s session`, error),
			);
		}
	}

	/** A session stopped working: what that means for its card. */
	async #judge(row: StoredCard, run: Card["run"], facts: SessionSummary, root: Root): Promise<void> {
		const working = row.body.stage === "working";
		const store = await root.get(BoardStore, {});
		const desk = await store.desk({ board: row.board, card: row.card }, root);
		const asking =
			run === "idle" && working
				? (desk.ask ?? null) !== null ||
					(await (await root.get(CardAgent, { session: row.body.session! })).asking({}, root))
				: false;
		const paused = this.#rests(row.board);
		const failed = working && !row.body.rest && run === "failed";
		const tries = desk.tries ?? 0;
		// Without a model every try fails alike.
		const wait = failed && facts.reason !== "no_model" && tries < RETRIES ? (RETRY_MS[tries] ?? LATER_MS) : undefined;
		if (failed ? wait !== undefined : tries > 0)
			await store.setDesk(
				{
					board: row.board,
					card: row.card,
					change:
						wait === undefined
							? { tries: 0, retryAt: 0 }
							: { tries: tries + 1, retryAt: Math.round(Date.now() + soon(wait)) },
				},
				root,
			);
		await changeCard(
			store,
			keyOf(row),
			({ body, inner }) => {
				// Something happened since the session was asked: the next look judges the card as it is then.
				if (body.job !== null || (body.stage === "working") !== working) return undefined;
				const base = { run, asking };
				const judged = Math.max(inner.judged, facts.answeredAt);
				if (!working || body.archived || body.rest) {
					if (body.run === run && body.asking === asking && inner.judged === judged) return undefined;
					return { body: base, inner: { judged } };
				}
				if (wait !== undefined && tries < RETRY_MS.length)
					return {
						body: base,
						inner: { judged },
						entries: [
							event(
								`The agent's run failed${facts.reason === undefined ? "" : ` (${facts.reason})`}. Trying again in ${wait < 60_000 ? `${wait / 1000} s` : `${wait / 60_000} min`} (${tries + 1} of ${RETRY_MS.length}).`,
							),
						],
					};
				if (run === "stopped" && paused && desk.held === true) return { body: base, inner: { judged } };
				if (run === "failed")
					return {
						body: { ...base, problem: problem("agent", failure(facts.reason)) },
						inner: { judged },
					};
				if (run === "stopped")
					return {
						body: { ...base, problem: problem("stopped", "Someone stopped the agent.") },
						inner: { judged },
					};
				// Finishing an item can leave another assigned item queued behind a dependency.
				const queued = this.#cards.some(
					(c) =>
						c.board === row.board &&
						c.body.assignee === body.session &&
						c.body.stage === "backlog" &&
						!c.body.archived &&
						c.body.dispatchedVersion !== c.body.assignmentVersion &&
						this.#runs.some((r) => r.board === row.board && r.body.cards.includes(c.card)),
				);
				const quiet =
					body.problem !== null || asking || inner.waiting || queued || facts.answeredAt <= inner.judged;
				if (quiet) {
					if (body.run === run && body.asking === asking && inner.judged === judged) return undefined;
					return { body: base, inner: { judged } };
				}
				return {
					body: {
						...base,
						problem: problem("stalled", "The agent stopped without offering the subtask or asking for anything."),
					},
					inner: { judged },
				};
			},
			root,
		);
	}

	// ------------------------------------------------------------ words and reviews

	/** Delivers pending entries to their cards' agents, in order per card. */
	deliver(rows: readonly { readonly board: BoardId; readonly card: CardId; readonly id: string }[]): void {
		for (const { board, card } of rows) {
			if (this.#deliveries.has(card)) continue;
			const done = this.#asServer((root) => this.#deliver({ board, card }, root), this.#life)
				.catch((error: unknown) => this.#report(`delivering to subtask ${card}`, error))
				.finally(() => {
					this.#deliveries.delete(card);
				});
			this.#deliveries.set(card, done);
		}
	}

	async #deliver(at: At, root: Root): Promise<void> {
		const store = await root.get(BoardStore, {});
		for (;;) {
			const pending = (await store.entries(at, root)).filter((each) => each.delivery === "pending");
			const [next] = pending;
			if (next === undefined) return;
			const row = await store.card(at, root);
			if (row?.body.promotion || row?.inner.activation) return;
			const session = row?.body.session ?? null;
			if (row === null || session === null) {
				// Before the start: part of the assignment.
				await store.delivered({ ...at, id: next.id }, root);
				continue;
			}
			const files = (await store.files(at, root)).filter((file) => file.entry === next.id);
			const leads = (await store.orchestrator({ board: at.board }, root)).session;
			const listed = files.map((file) => `- ${file.name} (attachment ${file.id}, ${file.mime})`).join("\n");
			const agent = await root.get(CardAgent, { session });
			await agent.say(
				{
					board: at.board,
					author: authorOf(next.author, leads),
					text: listed === "" ? next.text : `${next.text}\n\nAttached to subtask ${at.card}:\n${listed}`,
					pictures: picturesOf(files),
					requestId: `entry:${next.id}`,
				},
				root,
			);
			await store.delivered({ ...at, id: next.id }, root);
		}
	}

	/** Follows a review request until it settles; withdraws it once its card moved on without it. */
	#followReview(row: StoredCard, request: string): void {
		const stop = new AbortController();
		this.#reviews.set(request, stop);
		const ctx = withAbortSignal(stop.signal, this.#life);
		const at = keyOf(row);
		void this.#asServer(async (root) => {
			const ref = await root.get(RequestOutcomeOf, { request: request as RequestId });
			const outcome = await until(ref.outcome, (now) => now.kind !== "open", root);
			const board = await (await root.get(BoardStore, {})).board({ board: at.board }, root);
			if (board === null) return;
			const store = await root.get(BoardStore, {});
			// Comments the person wrote on lines go along with their answer.
			const answered = outcome.kind === "resolved" ? outcome.answers[0]?.person : undefined;
			const mine = (await store.notesNow(at, root)).filter(
				(note) => !note.sent && note.author.kind === "person" && note.author.person === answered,
			);
			const desk = await store.desk(at, root);
			const carrying = desk.carry === "ask" && outcome.kind !== "closed";
			if (carrying) {
				const taken =
					outcome.kind === "resolved" && (outcome.result as { text?: string }).text === TAKE_ALONG
						? "take"
						: "leave";
				await store.setDesk({ ...at, change: { carry: taken, ask: null } }, root);
				await changeCard(
					store,
					at,
					() =>
						outcome.kind === "resolved"
							? { body: { asking: false, job: newJob("start") }, inner: { request: "" } }
							: // Not now: the task is as it was before it was started.
								{ body: { asking: false, archived: true }, inner: { request: "" } },
					root,
				);
				if (outcome.kind !== "resolved")
					await store.setDesk({ board: at.board, card: LEAD, change: { begun: false } }, root);
				return;
			}
			const after = await changeCard(
				store,
				at,
				(now) => {
					if (now.inner.request !== request) return undefined;
					if (!needsPeople(now.body) || askOf(now, desk, board)?.about !== desk.about)
						return { inner: { request: "" } };
					if (outcome.kind === "resolved") {
						const answer = outcome.result as Static<typeof Review.answer> | Static<typeof Trouble.answer>;
						const who = outcome.answers[0];
						const by = { kind: "person" as const, person: who!.person, name: who?.name ?? "Someone" };
						if ("again" in answer)
							return withRequest(answer.again ? goOn(now.body, by) : told(now.body, by, answer.text));
						if (now.body.stage !== "review") return { inner: { request: "" } };
						if (
							answer.land &&
							now.body.branch &&
							(!now.body.review?.tip || now.body.review.policy !== reviewPolicy(board.config))
						)
							return {
								body: { ...moved(now.body, board.statuses, "working") },
								inner: { request: "" },
								entries: [entry(BOARD, "comment", "Offer a fresh review of the current commit.", "pending")],
							};
						if (answer.land)
							return { body: { job: newJob("land"), problem: null }, inner: { request: "", landedBy: by.name } };
						return {
							body: { ...moved(now.body, board.statuses, "working"), problem: null },
							inner: { request: "" },
							entries: [entry(by, "comment", withNotes(answer.text, mine), "pending")],
						};
					}
					// Left as it is: nobody is asked about it again.
					if (outcome.kind === "declined" && now.body.problem !== null)
						return {
							body: { problem: problem("stopped", now.body.problem.text) },
							inner: { request: "" },
						};
					if (outcome.kind === "declined") {
						// Dismissing an Inbox item is not an instruction to redo the work.
						return {
							body: {
								...moved(now.body, board.statuses, "working"),
								asking: false,
								rest: "paused" as const,
								progress: "Paused · Inbox item dismissed",
							},
							inner: { request: "" },
							entries: [event(outcome.why || "Paused after dismissal.")],
						};
					}
					// Expired or closed: the card stays in review, and in To do.
					return { inner: { request: "" } };
				},
				root,
			);
			if (after.body.review?.id !== row.body.review?.id && after.body.stage === "review") return;
			if (outcome.kind === "resolved" || outcome.kind === "declined")
				await store.setDesk({ ...at, change: { ask: null, handed: false, note: "", tries: 0, retryAt: 0 } }, root);
			if (after.body.stage === "working" && mine.length > 0)
				await store.sentNotes({ ...at, ids: mine.map((note) => note.id) }, root);
		}, ctx).catch((error: unknown) => {
			if (ctx.abortSignal?.aborted !== true) this.#report("a review", error);
		});
	}
}

/** The files an agent gets as pictures. */
function picturesOf(files: readonly CardFile[]) {
	return files.filter((file) => IMAGE_TYPES.includes(file.mime)).map(({ id, name, mime }) => ({ id, name, mime }));
}

/** What an agent hears after its run failed: nothing it did, so it looks where it stands and goes on. */
const TRY_AGAIN =
	"Your last run was cut off by an error outside your work. Look at where you stand (git status, the subtask's thread) and go on.";

const THE_BOARD: InputAuthor = { kind: "plugin", plugin: boardPlugin.name, name: "task board" };

/** Who a card's agent reads an entry as: people under the board's name, as they wrote on the card. */
function authorOf(author: Entry["author"], leads: SessionId | null): InputAuthor {
	const named = (name: string): InputAuthor => ({ ...THE_BOARD, name }) as InputAuthor;
	if (author.kind === "person") return named(`${author.name} on the subtask`);
	if (author.kind === "board") return THE_BOARD;
	return named(author.session === leads ? "the lead" : "Another agent on the subtask");
}

function keyOf({ board, card }: At): At {
	return { board, card };
}

/** What goes with a card whose problem people want tried again. */
export function goOn(body: Card, by: Entry["author"]): Changed | undefined {
	if (body.job !== null || body.problem === null) return undefined;
	const { kind } = body.problem;
	if (kind === "agent" || kind === "stalled" || kind === "stopped")
		return {
			body: { problem: null },
			entries: [entry(by, "event", "Go on with the subtask.", "pending")],
		};
	return {
		body: {
			job: kind === "cleanup" ? newJob("cleanup", "discard") : newJob(kind === "pr" ? "land" : kind),
			problem: null,
		},
	};
}

/** What goes with a person's words to a card's agent that asked or got stuck. */
function told(body: Card, by: Entry["author"], text: string): Changed {
	return {
		body: { asking: false, ...(body.session === null ? {} : { problem: null }) },
		entries: [entry(by, "comment", text, body.session === null ? "none" : "pending")],
	};
}

const withRequest = (changed: Changed | undefined): Changed => ({
	...changed,
	inner: { ...changed?.inner, request: "" },
});

const TAKE_ALONG = "Take it along";
const LEAVE_OUT = "Start without it";

/** Unsaved work in a few words: how much of it, and where. */
function unsavedWords({ dirty, ahead, top }: Pick<Unsaved, "dirty" | "ahead" | "top">): string {
	const count = (n: number, what: string) => (n === 0 ? [] : [`${n} ${what}${n === 1 ? "" : "s"}`]);
	return `${[...count(dirty.length, "uncommitted file"), ...count(ahead, "unmerged commit")].join(" and ")} in ${top.split("/").at(-1)}`;
}

const NOTHING_ASKED = {
	options: [] as string[],
	recommended: null,
	because: "",
	more: "",
	again: false,
	words: false,
} as const;

const oneLine = (text: string, max: number) => {
	const line =
		text
			.trim()
			.split("\n")[0]
			?.replace(/^[#>*\-\s]+/, "") ?? "";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** What people are asked about a card, short first; `about` says when it is another matter. `undefined`: nothing yet. */
function askOf(
	{ card, body, inner }: StoredCard,
	desk: Desk,
	{ board, workspace }: StoredBoard,
): { readonly type: string; readonly input: unknown; readonly about: string } | undefined {
	const at = { board, card, place: workspace, title: body.title };
	const note = desk.note.trim();
	if (body.problem !== null) {
		const { kind, text } = body.problem;
		const input: Static<typeof Trouble.input> = {
			...NOTHING_ASKED,
			...at,
			line: oneLine(text, 200) || "Something went wrong.",
			more: [text.trim().includes("\n") || text.length > 200 ? text : "", note]
				.filter((part) => part !== "")
				.join("\n\n"),
			again: kind !== "archive",
			words: body.session !== null,
		};
		return { type: Trouble.name, input, about: `${kind}:${text}:${note}`.slice(0, 400) };
	}
	if (body.asking) {
		// Asked in its own session: that request is in the Inbox already.
		if (!desk.ask) return undefined;
		const { question, options = [], recommended = null, because = "", more = "" } = desk.ask;
		const input: Static<typeof Trouble.input> = {
			...NOTHING_ASKED,
			...at,
			line: question,
			artifact: desk.ask.artifact,
			options,
			recommended,
			because,
			more: [note === "" ? "" : `**The lead says:** ${note}`, more].filter((part) => part !== "").join("\n\n"),
			words: desk.carry !== "ask",
		};
		return { type: Trouble.name, input, about: `ask:${JSON.stringify(input)}`.slice(0, 400) };
	}
	const changed = desk.changed || oneLine(body.summary, 160) || "Done, without a word on what changed.";
	const lead = oneLine(note, 200);
	const input: Static<typeof Review.input> = {
		...at,
		changed,
		tests: desk.tests ?? "",
		pr: body.pr,
		...(body.pr && body.review && desk.offeredReview === body.review.id && desk.offeredBase
			? { revision: { head: body.review.tip, base: desk.offeredBase, branch: inner.base } }
			: {}),
		checks: body.pr === "" ? "none" : desk.checks,
		lead,
		more: [note === lead ? "" : note, body.summary].filter((part) => part !== "").join("\n\n---\n\n"),
	};
	return {
		type: Review.name,
		input,
		about: `review:${body.review?.id ?? ""}:${body.branch}:${body.summary}:${note}`.slice(0, 400),
	};
}

export function newJob(kind: Job["kind"], work?: Job["work"]): Job {
	return { kind, step: "queued", since: epochNow(), ...(work === undefined ? {} : { work }) };
}

/** Why an agent's run failed, for people. */
function failure(reason: string | undefined): string {
	if (reason === "no_model")
		return "The agent has no model. Choose one in the project's session defaults for new subtasks, or in this subtask's session, then retry.";
	return `The agent's run failed${reason === undefined ? "" : ` (${reason})`}. Its session says more.`;
}

function wordsOf(error: unknown): Problem["text"] {
	return error instanceof Error ? error.message : String(error);
}

/** Rejects once `ctx` ends. */
function aborted(ctx: Context): Promise<never> {
	return new Promise((_resolve, reject) => {
		const signal = ctx.abortSignal;
		if (signal?.aborted) reject(signal.reason);
		signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
	});
}

function sleep(ms: number, ctx: Context): Promise<void> {
	return new Promise((resolve, reject) => {
		const signal = ctx.abortSignal;
		if (signal?.aborted) return reject(signal.reason);
		const end = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", end);
			resolve();
		}, ms);
		signal?.addEventListener("abort", end, { once: true });
	});
}
