// The board kind's methods: checks what a caller asks against the card as it is now, and writes it. Anything that takes
// time (worktrees, sessions, landing) is only written down here as the card's job; the engine does it.

import {
	type Ctx,
	callerKeyOf,
	epochNow,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	NO_KIND,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentTools, type ConversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, ServerRuntime, SessionAccess, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, placedLocation } from "@earendil-works/pi-roam/v1/server/environments";
import {
	AgentConversation,
	SessionControl,
	SessionDefaultsKind,
	type SessionSummary,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { faultOf } from "../../inbox/contract.ts";
import {
	ABANDONED,
	AT_ONCE,
	AT_ONCE_ALL,
	type Author,
	type BoardId,
	BoardKind,
	type Card,
	type CardChange,
	type CardFile,
	type CardId,
	CHUNK,
	FILE_MAX,
	FIRST_CONFIG,
	IMAGE_TYPES,
	type NewCard,
	type Note,
	SHAPED,
	type Someone,
	type Status,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { CardAgent } from "../own.ts";
import { boardPlugin } from "../plugin.ts";
import { address, endpoint } from "../shared/address.ts";
import {
	activeItems,
	asksNow,
	checklistItem,
	currentCard,
	entry,
	event,
	excerptOf,
	hasCycle,
	isAbandoned,
	isDone,
	LEAD,
	moved,
	newCard,
	orderFor,
	takesPlace,
	unblocked,
} from "../shared/cards.ts";
import { withNotes } from "../shared/notes.ts";
import { DEFAULT_GUIDE } from "../shared/orchestrator.ts";
import { readChanges, readTexts } from "./changes.ts";
import { linesOf } from "./diff.ts";
import { goOn, newJob, reviewPolicy } from "./engine.ts";
import { BoardFiles, FileBox } from "./files.ts";
import { checkCheckout, type Place, repoOf, workState } from "./git.ts";
import { runOn } from "./machine.ts";
import { BoardStore, changeCard, firstInner, NO_ORCHESTRATOR, type StoredBoard, type StoredCard } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;
const RESUMED = "The board was paused and goes on now. Go on where you stopped.";
/** How often the orchestrator sends one card back before a person has to look. */
const SENDS_BACK = 3;
/** How often an agent may set another card's agent going, all told, before a person has a say: every loop ends here. */
const WAKES = 8;

type ErrorKey = Extract<Parameters<typeof messages.message>[0], `error${string}`>;

/** Agents read only the error's own text, so it says why in words too. */
function no(key: Exclude<ErrorKey, "errorDirty">): never {
	throw invalid("args", `kanbanestrator: ${key}. ${messages.in(undefined)(key)}`, { message: messages.message(key) });
}

/** The folder `workspace`'s own session defaults name (a project's); none where they name none. */
async function projectFolder(workspace: WorkspaceId, ctx: Root): Promise<Location | null> {
	const list = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "here" });
	const [row] = (await until(list.list, () => true, ctx)).rows;
	const thing = row === undefined ? undefined : idOf(SessionDefaultsKind, row);
	if (thing === undefined) return null;
	const read = withTicks(await ctx.get(SessionDefaultsKind.contract, { workspace, thing }), "read");
	const location = read === undefined ? null : (await until(read.defaults, () => true, ctx)).location;
	return location?.kind === "folder" ? location.location : null;
}

// A solo adoption or run reserves several cards. Serialize those decisions with checklist claims
// across all callers on this server. Each card still commits by revision against engine updates.

const turns = new Map<BoardId, Promise<void>>();
async function exclusive<T>(board: BoardId, fn: () => Promise<T>): Promise<T> {
	const before = turns.get(board);
	const turn = Promise.withResolvers<void>();
	turns.set(board, turn.promise);
	await before;
	try {
		return await fn();
	} finally {
		turn.resolve();
		if (turns.get(board) === turn.promise) turns.delete(board);
	}
}

export function serveBoards(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, BoardKind, {
		implement: ({ thing, workspace, caller, granted, self }) => {
			const board = thing as BoardId;
			const store = self.get(BoardStore, {});
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const keep = self.registry(MachineConnections);
			const boardRows = self.liveQuery(store.boards.one, { board }, { first: 1 });
			const box = () => new FileBox(runtime.value.dataDir);
			const manages = granted.has("manage");

			const boardNow = async (ctx: Root): Promise<StoredBoard> =>
				(await store.board({ board }, ctx)) ?? no("errorCard");
			const soloOwner = async (ctx: Root) => {
				const desk = await store.desk({ board, card: LEAD }, ctx);
				return desk.begun && desk.seat && (await store.orchestrator({ board }, ctx)).session === null
					? desk.seat
					: undefined;
			};
			const cardNow = async (card: CardId, ctx: Root): Promise<StoredCard> =>
				(await store.card({ board, card }, ctx)) ?? no("errorCard");
			const change = (card: CardId, fn: Parameters<typeof changeCard>[2], ctx: Root) =>
				changeCard(
					store,
					{ board, card },
					(now) => {
						if (now.body.archived) no("errorArchived");
						if (now.body.promotion) no("errorBusy");
						return fn(now);
					},
					ctx,
				);

			/** The caller as the thread names them. */
			const author = async (ctx: Root): Promise<Author> => {
				const who = ctx.principal;
				if (caller.kind === "person")
					return { kind: "person", person: caller.person, name: who?.kind === "person" ? who.name : "Someone" };
				if (caller.kind === "agent") {
					const own = await store.cardOfSession({ session: caller.session }, ctx);
					return { kind: "agent", session: caller.session, ...(own === null ? {} : { card: own.card }) };
				}
				return { kind: "board" };
			};
			const someone = (by: Author): Someone | null =>
				by.kind === "person" ? { person: by.person, name: by.name } : null;

			/** Refuses unless the calling agent's session is the card's. */
			const own = ({ body }: StoredCard, conversation?: ConversationKey): void => {
				if (
					caller.kind !== "agent" ||
					!body.session ||
					body.promotion ||
					body.session !== address(caller.session, conversation)
				)
					throw forbidden("kanbanestrator: only the subtask's own agent does that", {
						message: messages.message("errorNotYours"),
					});
			};
			const reporter = (row: StoredCard): Author => ({ kind: "agent", session: row.body.session!, card: row.card });
			const reporting = (row: StoredCard, conversation?: ConversationKey) => {
				own(row, conversation);
				const { body } = row;
				if (body.archived || (body.stage !== "working" && body.stage !== "review")) no("errorStage");
				if (body.job?.kind === "start" || body.problem?.kind === "start") no("errorBusy");
			};
			/** Refuses unless the calling agent is the board's orchestrator. */
			const leads = async (ctx: Root): Promise<void> => {
				const { session } = await store.orchestrator({ board }, ctx);
				if (caller.kind !== "agent" || caller.session !== session)
					throw forbidden("kanbanestrator: only the lead does that", {
						message: messages.message("errorLeads"),
					});
			};
			const isBy = (by: Author, note: Note): boolean =>
				(by.kind === "person" && note.author.kind === "person" && note.author.person === by.person) ||
				(by.kind === "agent" && note.author.kind === "agent" && note.author.session === by.session);
			/** The caller's comments on lines the card's agent hasn't got yet: they go with their next words to it. */
			const unsent = async (card: CardId, by: Author, ctx: Root): Promise<Note[]> =>
				(await store.notesNow({ board, card }, ctx)).filter((note) => !note.sent && isBy(by, note));
			const sentNotes = async (card: CardId, notes: readonly Note[], ctx: Root): Promise<void> => {
				if (notes.length > 0) await store.sentNotes({ board, card, ids: notes.map((note) => note.id) }, ctx);
			};
			/** How often the calling agent set the card's agent going since a person last wrote on the card. */
			const wakes = async (card: CardId, by: Author, ctx: Root): Promise<number> => {
				const said = await store.entries({ board, card }, ctx);
				const last = said.findLastIndex((each) => each.author.kind === "person");
				return said
					.slice(last + 1)
					.filter(
						(each) =>
							each.author.kind === "agent" &&
							by.kind === "agent" &&
							each.author.session === by.session &&
							each.delivery !== "none",
					).length;
			};
			const maySend = async (session: SessionId, ctx: Root): Promise<void> => {
				// An agent on this board may put work back in front of another card's agent only as a person's helper would:
				// through the card, which says who wrote it.
				if (caller.kind !== "person") return;
				const access = await ctx.get(SessionAccess, {
					session: endpoint(session).session,
					callerKey: callerKeyOf(caller),
				});
				const answer = await until(access.answer, () => true, ctx);
				if (answer?.ticks.includes("send") !== true) no("errorSend");
			};

			/**
			 * What the caller had written to a session's agent when a pause stopped it, before the agent read it: Roam gives
			 * such words back to their writer. Resuming says them again, so steering is never lost.
			 */
			const sayAgain = async (session: SessionId, ctx: Root): Promise<void> => {
				const [facts] = await things.factsOf({ rows: [endpoint(session).session] }, ctx);
				const main = endpoint(session).conversation ?? (facts?.summary as SessionSummary | null | undefined)?.main;
				if (main === undefined) return;
				const talk = withTicks(
					await ctx.get(AgentConversation, { session: endpoint(session).session, conversation: main }),
					"send",
				);
				if (talk === undefined) return;
				// Taken back once: not if their composer was faster.
				for (const { item, said } of await until(talk.returned, () => true, ctx))
					if (await talk.take({ item }, ctx))
						await talk.submit({ parts: [said], whenBusy: "steer", requestId: `again:${session}:${item}` }, ctx);
			};

			const blockers = async (
				waits: readonly { readonly card: CardId; readonly on: readonly CardId[] }[],
				known: readonly CardId[],
				ctx: Root,
			): Promise<void> => {
				const all = await store.cardsNow({ board }, ctx);
				const graph = new Map<CardId, readonly CardId[]>(all.map((row) => [row.card, row.body.blockedBy]));
				for (const id of known) graph.set(id, []);
				for (const { on } of waits) for (const id of on) if (!graph.has(id)) no("errorCard");
				for (const { card, on } of waits) graph.set(card, on);
				if (hasCycle(graph)) no("errorCycle");
			};

			/** Only an unassigned task can acquire a new lead. An archived chat still owns its task. */
			const available = async (session: SessionId | null, ctx: Root) => {
				if (session === null) return null;
				const [state] = await things.archivedOf({ workspaces: [session] }, ctx);
				if (state === undefined || state.archived) no("errorLeadUnavailable");
				return session;
			};
			const chatNow = async (ctx: Root) =>
				available((await store.desk({ board, card: LEAD }, ctx)).seat ?? null, ctx);
			const makeLead = (session: SessionId, row: StoredBoard, ctx: Root) =>
				store.setOrchestrator({ board, session, by: { person: row.owner, name: "Owner" } }, ctx);
			/** Whether the chat works on the task by itself. */
			const alone = ({ body }: StoredCard, chat: SessionId) =>
				body.session === chat && !body.archived && body.stage !== "done";

			const create = async (
				inputs: readonly NewCard[],
				ctx: Root,
				adopting: SessionId | null = null,
				previous?: { row: StoredCard; place: Place },
			): Promise<CardId[]> => {
				const by = await author(ctx);
				const [row, all] = await Promise.all([boardNow(ctx), store.cardsNow({ board }, ctx)]);
				const first = row.statuses.find((each) => each.stage === "backlog")?.id ?? no("errorColumn");
				const shaped = row.statuses.find((each) => each.id === SHAPED)?.id ?? first;
				// An agent's cards belong to whoever its own card belongs to.
				let responsible = someone(by);
				let from: CardId | null = null;
				if (previous) {
					from = previous.row.card;
					responsible = previous.row.body.responsible;
				} else if (by.kind === "agent" && by.card !== undefined) {
					from = by.card;
					responsible = all.find((each) => each.card === by.card)?.body.responsible ?? null;
				} else if (by.kind === "agent") {
					const lead = await store.orchestrator({ board }, ctx);
					if (lead.session === by.session) responsible = lead.by;
				}
				const bodies = all.map((each) => each.body);
				let order = Math.max(orderFor(bodies, first, "", ""), orderFor(bodies, shaped, "", ""));
				const made: Card[] = [];
				// An agent that forgets the blockers would start its whole plan at once.
				if (
					caller.kind === "agent" &&
					inputs.some((each) => each.begin === "when-unblocked" && !each.blockedBy?.length)
				)
					no("errorNothingBlocks");
				for (const input of inputs) {
					const status = input.shaped === true ? shaped : first;
					const card = newCard(input, { status, order, by: responsible, createdFrom: from, blockedBy: [] });
					if (card.title === "") no("errorCard");
					if (adopting !== null) card.session = adopting;
					if (previous) {
						card.branch = previous.place.branch;
						card.worktree = previous.place.path;
					}
					made.push(card);
					order += 1024;
				}
				// `#2` names the second card of this call.
				const named = (id: string): CardId => {
					const match = /^#(\d+)$/.exec(id);
					return match === null ? id : (made[Number(match[1]) - 1]?.id ?? no("errorCard"));
				};
				made.forEach((card, index) => {
					card.blockedBy = [...new Set((inputs[index]?.blockedBy ?? []).map(named))];
				});
				await blockers(
					made.map((card) => ({ card: card.id, on: card.blockedBy })),
					made.map((card) => card.id),
					ctx,
				);
				await store.addCards(
					{
						board,
						cards: made.map((body, index) => ({
							body: { ...body, autoStart: body.autoStart && body.worker === "agent" },
							inner: {
								...firstInner(inputs[index]?.description ?? ""),
								...(previous ? { base: previous.place.base, repo: previous.row.inner.repo } : {}),
							},
							files: [...(inputs[index]?.files ?? [])],
						})),
					},
					ctx,
				);
				return made.map((card) => card.id);
			};

			const edit = async (card: CardId, asked: CardChange, ctx: Root): Promise<void> => {
				if (asked.blockedBy !== undefined) await blockers([{ card, on: asked.blockedBy }], [], ctx);
				const by = await author(ctx);
				const all =
					asked.blockedBy === undefined ? [] : (await store.cardsNow({ board }, ctx)).map((row) => row.body);
				const open = all.filter((each) => asked.blockedBy?.includes(each.id) && !isDone(each));
				const holds = (body: Card) =>
					open.some((each) => !body.blockedBy.includes(each.id)) &&
					body.stage === "working" &&
					body.session !== null &&
					!(caller.kind === "agent" && caller.session === body.session);
				await change(
					card,
					({ body, inner }) => {
						if (asked.autoStart && body.assignee) no("errorBusy");
						const title = asked.title?.trim();
						if (title === "") no("errorCard");
						// The agent has read the old one: it hears of the new.
						const said =
							asked.description !== undefined &&
							asked.description !== inner.description &&
							body.session !== null &&
							body.stage !== "done" &&
							!(caller.kind === "agent" && caller.session === body.session);
						return {
							body: {
								...(title === undefined ? {} : { title }),
								...(asked.description === undefined ? {} : { excerpt: excerptOf(asked.description) }),
								...(asked.labels === undefined ? {} : { labels: [...new Set(asked.labels)] }),
								...(asked.blockedBy === undefined ? {} : { blockedBy: [...new Set(asked.blockedBy)] }),
								...(asked.autoStart === undefined
									? {}
									: { autoStart: asked.autoStart && body.stage === "backlog" }),
							},
							inner: {
								...(asked.description === undefined ? {} : { description: asked.description }),
								// Under way already: its agent stops, and is woken once they are done.
								...(holds(body) ? { waiting: true } : {}),
							},
							entries: [
								...(holds(body)
									? [
											entry(
												by,
												"event",
												`This subtask now waits for ${open.map((each) => `#${each.number} “${each.title}”`).join(", ")}. Commit nothing more and end your turn: you are woken once that is done.`,
												"pending",
											),
										]
									: []),
								...(said
									? [
											entry(
												by,
												"event",
												`Changed the subtask's description. It says now:\n\n${asked.description}`,
												"pending",
											),
										]
									: []),
							],
							files: asked.files ?? [],
						};
					},
					ctx,
				);
			};

			/** Starts a card, or queues it where the board, or all boards together, have no room; whether it started. */
			const start = async (card: CardId, ctx: Root, independent = false): Promise<boolean> =>
				exclusive(board, async () => {
					if (await soloOwner(ctx)) no("errorBusy");
					const [row, all, everywhere, limit] = await Promise.all([
						boardNow(ctx),
						store.cardsNow({ board }, ctx),
						store.everyCard({}, ctx),
						store.limitNow({}, ctx),
					]);
					const byId = new Map(everywhere.map((each) => [each.card, each.body]));
					const busy = (rows: readonly StoredCard[]) => rows.filter((each) => takesPlace(each.body, byId)).length;
					// Grown from a chat, it waits a moment: the engine first looks whether the chat has unsaved work.
					const chat = (await store.desk({ board, card: LEAD }, ctx)).seat ?? null;
					const room = chat === null && busy(all) < row.atOnce && busy(everywhere) < limit;
					const after = await change(
						card,
						({ body }) => {
							if (body.assignee) no("errorBusy");
							// Started already, or on its way: nothing more to do.
							if (body.job?.kind === "start" || body.stage === "working") return undefined;
							if (body.job !== null) no("errorBusy");
							if (body.stage !== "backlog") no("errorStage");
							if (row.config.paused && body.worker === "agent") no("errorPaused");
							if (!unblocked(body, byId)) no("errorBlocked");
							if (body.worker === "agent" && !room)
								return { body: { independent, autoStart: true, problem: null } };
							return {
								body: {
									...moved(body, row.statuses, "working"),
									independent,
									autoStart: false,
									problem: null,
									...(body.worker === "agent" ? { job: newJob("start") } : {}),
								},
							};
						},
						ctx,
					);
					return after.body.stage === "working";
				});

			const landCard = async (card: CardId, by: Author, ctx: Root, review?: string): Promise<void> => {
				await change(
					card,
					({ body }) => {
						if (body.assignee) no("errorBusy");
						if (body.branch && (body.stage !== "review" || !body.review || body.review.id !== review))
							no("errorOldChanges");
						if (body.job?.kind === "land" || body.job?.kind === "pr") return undefined;
						if (body.job !== null) no("errorBusy");
						if (body.stage === "done") no("errorStage");
						// The request goes with it (`request: ""`): the engine stops following and withdraws it.
						return {
							body: { job: newJob("land"), problem: null },
							inner: { landedBy: by.kind === "person" ? by.name : "" },
						};
					},
					ctx,
				);
			};

			const toReview = (body: Card, statuses: readonly Status[]): Partial<Card> => {
				if (body.stage === "done") no("errorStage");
				if (body.job !== null) no("errorBusy");
				return { ...moved(body, statuses, "review"), problem: null, asking: false };
			};

			/** What the card's worktree holds; `undefined`: it has none. */
			const work = async (row: StoredCard, ctx: Root) => {
				if (row.body.branch === "") return undefined;
				const { location } = await boardNow(ctx);
				if (location === null) return undefined;
				const run = await runOn(things, keep.value, workspace, location.machine, ctx);
				const repo = await repoOf(run, location.folder);
				if (repo === undefined) return undefined;
				const place: Place = { path: row.body.worktree, branch: row.body.branch, base: row.inner.base };
				return workState(run, repo, place);
			};
			const committed = async (row: StoredCard, ctx: Root) => {
				const state = await work(row, ctx);
				if (row.body.branch && (!state?.exists || !state.tip)) no("errorOldChanges");
				if (state !== undefined && state.dirty.length > 0) {
					const files = state.dirty.slice(0, 30).join("\n");
					throw invalid("args", `kanbanestrator: uncommitted changes:\n${files}`, {
						message: messages.message("errorDirty", files),
					});
				}
				return state;
			};

			/** Words for the lead, for the chat the task grew from before it leads, or for a lead made now. */
			const tellLead = async (
				{ id, text, files }: { id: string; text: string; files?: readonly string[] | undefined },
				ctx: Root,
			): Promise<void> => {
				if (text.trim() === "" && (files ?? []).length === 0) return;
				const { session: leading, by: before } = await store.orchestrator({ board }, ctx);
				let session = leading === null ? await chatNow(ctx) : await available(leading, ctx);
				const row = await boardNow(ctx);
				// An agent, or the server making a task, speaks for the board's owner.
				const who =
					ctx.principal?.kind === "person"
						? { person: ctx.principal.person, name: ctx.principal.name }
						: (before ?? { person: row.owner, name: "Owner" });
				if (session === null) {
					const made = await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: row.workspace,
							name: "Lead",
							input: {
								nameFromFirstMessage: false,
								...(row.location === null
									? {}
									: { location: { kind: "folder" as const, location: row.location } }),
							},
							by: { kind: "person", person: who.person },
						},
						ctx,
					);
					session = sessionOf(made.workspace);
					await store.setOrchestrator({ board, session, by: who }, ctx);
				} else await maySend(session, ctx);
				const attached: CardFile[] = [];
				for (const file of files ?? []) {
					const found = await store.file({ id: file }, ctx);
					if (found?.board === board && found.complete) attached.push(found.file);
				}
				const listed = attached.map((file) => `- ${file.name} (attachment ${file.id}, ${file.mime})`).join("\n");
				const to = session;
				await runtime.value.host.root(async (root) => {
					await (await root.get(CardAgent, { session: to })).say(
						{
							board,
							author:
								caller.kind === "agent"
									? { kind: "plugin", plugin: boardPlugin.name, name: "Another agent" }
									: { kind: "person", ...who },
							text: listed === "" ? text : `${text}\n\nAttached:\n${listed}`,
							pictures: attached
								.filter((file) => IMAGE_TYPES.includes(file.mime))
								.map(({ id, name, mime }) => ({ id, name, mime })),
							requestId: `tell:${id}`,
						},
						root,
					);
				}, ctx);
			};

			return {
				info: () =>
					self.derive([boardRows], ([{ rows }]) => ({
						location: rows[0]?.location ?? null,
						config: rows[0]?.config ?? FIRST_CONFIG,
						statuses: rows[0]?.statuses ?? [],
						goal: rows[0]?.goal ?? "",
					})),
				orchestrator: () =>
					self.derive([self.liveQuery(store.orchestrators.ofBoard, { board }, { first: 1 })], ([{ rows }]) => ({
						...(rows[0]?.body ?? NO_ORCHESTRATOR),
						guide: rows[0]?.body.guide || DEFAULT_GUIDE,
					})),
				runs: () =>
					self.derive([self.liveQuery(store.runs.ofBoard, { board }, { first: 10_000 })], ([{ rows }]) => {
						const all = rows.map((row) => row.body).sort((a, b) => b.startedAt - a.startedAt);
						return [
							...all.filter((run) => run.state === "active"),
							...all.filter((run) => run.state !== "active").slice(0, 5),
						];
					}),
				changes: () =>
					self.derive([self.liveQuery(store.changes.ofBoard, { board }, { first: 100_000 })], ([{ rows }]) =>
						rows.map((row) => row.body),
					),
				desks: () =>
					self.derive([self.liveQuery(store.desks.ofBoard, { board }, { first: 100_000 })], ([{ rows }]) =>
						rows.map((row) => row.body),
					),
				handOver: async ({ card, note }, ctx) => {
					await leads(ctx);
					const by = await author(ctx);
					const row = await cardNow(card, ctx);
					if (!asksNow(row.body)) no("errorNothingAsked");
					await change(card, () => ({ entries: note.trim() === "" ? [] : [entry(by, "comment", note)] }), ctx);
					// The note is optional; the decision is already visible.
					await store.setDesk({ board, card, change: { handed: true, note } }, ctx);
					return null;
				},
				setModel: async ({ card, model, thinking }, ctx) => {
					const { body } = await cardNow(card, ctx);
					if (body.session !== null) no("errorStage");
					await store.setDesk({ board, card, change: { model, thinking } }, ctx);
					return null;
				},
				notes: () =>
					self.derive([self.liveQuery(store.notes.ofBoard, { board }, { first: 100_000 })], ([{ rows }]) =>
						rows
							.map((row) => row.body)
							.filter(
								(note) =>
									note.sent ||
									note.author.kind !== "person" ||
									(caller.kind === "person" && note.author.person === caller.person),
							),
					),
				diff: async ({ card }, ctx) => {
					const [at, row] = await Promise.all([boardNow(ctx), cardNow(card, ctx)]);
					return (await readChanges(store, things, keep.value, row, at, ctx)) ?? no("errorNoChanges");
				},
				diffFiles: async ({ card, from, to, paths }, ctx) => {
					const at = await boardNow(ctx);
					await cardNow(card, ctx);
					return (
						(await readTexts(things, keep.value, at, { card, from, to, paths }, ctx)) ?? no("errorOldChanges")
					);
				},
				note: async ({ card, id, path, side, line, endLine, quote, text }, ctx) => {
					const by = await author(ctx);
					const row = await cardNow(card, ctx);
					if (row.body.archived) no("errorArchived");
					if (row.body.stage === "done" || row.body.branch === "") no("errorStage");
					const before = (await store.notesNow({ board, card }, ctx)).find((note) => note.id === id);
					if (before !== undefined && (before.sent || !isBy(by, before))) no("errorNote");
					const end = Math.max(line, endLine);
					let lines = quote;
					if (lines === undefined) {
						// An agent names lines; what they say is read here, so the comment finds them again.
						const at = await boardNow(ctx);
						if (side !== "new" || at.location === null || path.split("/").includes("..")) no("errorNote");
						const run = await runOn(things, keep.value, workspace, at.location.machine, ctx);
						lines = (await linesOf(run, row.body.worktree, path, line, end)) ?? no("errorNoLines");
					}
					const body: Note = {
						id,
						card,
						path,
						side,
						line,
						endLine: end,
						quote: lines.slice(0, 20_000),
						text,
						author: by,
						at: before?.at ?? epochNow(),
						sent: false,
					};
					await store.putNote({ board, card, id, body }, ctx);
					return null;
				},
				removeNote: async ({ card, id }, ctx) => {
					const by = await author(ctx);
					const note = (await store.notesNow({ board, card }, ctx)).find((each) => each.id === id);
					if (note === undefined) return null;
					// A sent one, or an agent's, is anybody's to clear away; a person's draft theirs alone.
					if (!isBy(by, note) && !note.sent && note.author.kind === "person") no("errorNote");
					await store.removeNote({ board, card, id }, ctx);
					return null;
				},
				atOnce: () => self.derive([boardRows], ([{ rows }]) => rows[0]?.atOnce ?? AT_ONCE),
				atOnceAll: () =>
					self.derive(
						[self.liveQuery(store.limit.all, {}, { first: 1 })],
						([{ rows }]) => rows[0]?.atOnce ?? AT_ONCE_ALL,
					),
				setAtOnceAll: async ({ atOnce }, ctx) => {
					await store.setLimit({ atOnce }, ctx);
					return null;
				},
				setGoal: async ({ goal }, ctx) => {
					await store.setGoal({ board, goal }, ctx);
					return null;
				},
				setChat: async ({ session }, ctx) =>
					exclusive(board, async () => {
						if (await soloOwner(ctx)) no("errorBusy");
						await store.setDesk({ board, card: LEAD, change: { seat: session } }, ctx);
						return null;
					}),
				begin: async ({ id, text }, ctx) =>
					exclusive(board, async () => {
						if ((await store.cardsNow({ board }, ctx)).some(({ body }) => body.assignee && checklistItem(body)))
							no("errorBusy");
						const chat = await chatNow(ctx);
						if (chat !== null) {
							if ((await store.cardsNow({ board }, ctx)).some((each) => alone(each, chat))) no("errorBusy");
							await makeLead(chat, await boardNow(ctx), ctx);
						}
						await store.setDesk({ board, card: LEAD, change: { begun: true } }, ctx);
						await tellLead({ id, text }, ctx);
						return null;
					}),
				adopt: async ({ title, description }, ctx) =>
					exclusive(board, async () => {
						const chat = (await chatNow(ctx)) ?? no("errorNoAgent");
						const live = (await store.cardsNow({ board }, ctx)).filter(({ body }) => !body.archived);
						if (live.some(({ body }) => !checklistItem(body) || body.assignee)) no("errorBusy");
						const previous = await store.orchestrator({ board }, ctx);
						if (previous.session !== null) {
							if (previous.session !== chat || (await store.desk({ board, card: LEAD }, ctx)).begun)
								no("errorBusy");
							await store.setOrchestrator({ board, session: null, by: null }, ctx);
						}
						await store.setDesk({ board, card: LEAD, change: { begun: true } }, ctx);
						const [id] = await create([{ title, description, begin: "now" }], ctx, chat);
						// It keeps the name it has.
						await store.setDesk({ board, card: id!, change: { named: title.slice(0, 200) } }, ctx);
						return id!;
					}),
				followUp: ({ conversation, card, title, description, worktree, branch }, ctx) =>
					exclusive(board, async () => {
						const previous = await cardNow(card, ctx);
						own(previous, conversation);
						const { body } = previous;
						const session = body.session ?? no("errorNoAgent");
						const cards = (await store.cardsNow({ board }, ctx)).map((row) => row.body);
						if (
							body.stage !== "done" ||
							body.archived ||
							isAbandoned(body) ||
							currentCard(cards, session)?.id !== card
						)
							no("errorStage");
						if (
							body.job ||
							body.problem ||
							body.worktree ||
							body.branch ||
							cards.some((c) => c.session === session && !c.archived && c.stage !== "done")
						)
							no("errorBusy");
						const location = (await boardNow(ctx)).location ?? no("errorStage");
						const run = await runOn(things, keep.value, workspace, location.machine, ctx);
						const repo = (await repoOf(run, location.folder)) ?? no("errorStage");
						if (repo.common !== previous.inner.repo) no("errorStage");
						const place = { path: worktree, branch, base: previous.inner.base };
						await checkCheckout(run, repo, place);
						if (
							cards.some(
								(c) => !c.archived && c.stage !== "done" && (c.worktree === worktree || c.branch === branch),
							)
						)
							no("errorBusy");
						const [id] = await create([{ title, description, begin: "now" }], ctx, session, {
							row: previous,
							place,
						});
						await store.setDesk({ board, card: id!, change: { named: title.trim() } }, ctx);
						return id!;
					}),
				ask: async ({ conversation, card, ask }, ctx) => {
					const worker = await cardNow(card, ctx);
					reporting(worker, conversation);
					const fault = faultOf(ask);
					if (fault !== undefined) throw invalid("args", fault);
					await store.setDesk({ board, card, change: { ask, handed: false, note: "" } }, ctx);
					const options = (ask.options ?? []).map(
						(option, index) => `- ${option}${index === ask.recommended ? " (recommended)" : ""}`,
					);
					const said = [ask.question, options.join("\n"), ask.because ?? "", ask.more ?? ""];
					const words = entry(reporter(worker), "comment", said.filter((part) => part !== "").join("\n\n"));
					await change(card, () => ({ body: { rest: null }, entries: [words] }), ctx);
					return null;
				},
				cards: () =>
					self.derive([self.liveQuery(store.cards.ofBoard, { board }, { first: 100_000 })], ([{ rows }]) =>
						rows.map((row) => row.body),
					),
				card: async ({ card }, ctx) => {
					const row = await cardNow(card, ctx);
					const [entries, files] = await Promise.all([
						store.entries({ board, card }, ctx),
						store.files({ board, card }, ctx),
					]);
					return { description: row.inner.description, entries, files };
				},
				readFile: async ({ file, offset }, ctx) => {
					const row = await store.file({ id: file }, ctx);
					if (row === null || row.board !== board || !row.complete) return no("errorFile");
					const data = await box().read(file, offset, CHUNK);
					return { info: row.file, data: data ?? no("errorFile") };
				},

				create: ({ cards }, ctx) => create(cards, ctx),
				change: async ({ card, change: asked }, ctx) =>
					exclusive(board, async () => {
						if (asked.autoStart && (await soloOwner(ctx))) no("errorBusy");
						await edit(card, asked, ctx);
						return null;
					}),
				move: async ({ card, status, before, review }, ctx) => {
					const [row, all, now] = await Promise.all([
						boardNow(ctx),
						store.cardsNow({ board }, ctx),
						cardNow(card, ctx),
					]);
					const to = row.statuses.find((each) => each.id === status) ?? no("errorColumn");
					const abandoned = isAbandoned(now.body);
					if (abandoned && to.id !== ABANDONED) {
						if (to.stage !== "backlog") no("errorStage");
						if (caller.kind === "agent") no("errorPeopleOnly");
						const said = event("Taken up again.", await author(ctx));
						const order = orderFor(
							all.map((each) => each.body),
							status,
							card,
							before,
						);
						await change(
							card,
							({ body }) => {
								if (body.job !== null) no("errorBusy");
								if (!isAbandoned(body)) return undefined;
								// It starts anew, on the branch its work was left on if there was any.
								return {
									body: {
										status,
										stage: to.stage,
										order,
										session: null,
										run: "none",
										problem: null,
										autoStart: false,
									},
									inner: { judged: 0, request: "", base: "" },
									entries: [said],
								};
							},
							ctx,
						);
						return null;
					}
					if (to.id === ABANDONED && !abandoned) {
						if (caller.kind !== "person" || !manages) no("errorPeopleOnly");
						if (now.body.stage === "done") no("errorStage");
						const said = event("Abandoned.", await author(ctx));
						const order = orderFor(
							all.map((each) => each.body),
							status,
							card,
							before,
						);
						await change(
							card,
							({ body }) => {
								if (body.job !== null && (body.job.kind !== "pr" || body.job.step === "publishing"))
									no("errorBusy");
								if (body.stage === "done") return undefined;
								return {
									body: {
										status,
										stage: to.stage,
										order,
										job: newJob("cleanup"),
										problem: null,
										autoStart: false,
										asking: false,
										rest: null,
										progress: "",
									},
									inner: { waiting: false },
									entries: [said],
								};
							},
							ctx,
						);
						return null;
					}
					if (to.stage === "done" && now.body.stage !== "done") {
						if (caller.kind !== "person" || !manages)
							throw forbidden("kanbanestrator: landing needs the manage tick", {
								message: messages.message("errorPeopleOnly"),
							});
						await landCard(card, await author(ctx), ctx, review);
						return null;
					}
					if (to.stage === "working" && now.body.stage === "backlog") {
						// Queued: it stays where it is until its turn comes.
						if (!(await start(card, ctx))) return null;
					} else if (to.stage !== now.body.stage) {
						// Back to the backlog only while nothing was started; done is final.
						if (now.body.stage === "done" || (to.stage === "backlog" && now.body.session !== null))
							no("errorStage");
						if (to.stage === "review" && now.body.stage === "backlog") no("errorStage");
						if (caller.kind === "agent") no("errorPeopleOnly");
					}
					const order = orderFor(
						all.map((each) => each.body),
						status,
						card,
						before,
					);
					await change(
						card,
						({ body }) => {
							if (body.stage !== to.stage && body.job !== null) no("errorBusy");
							return {
								body: {
									status,
									stage: to.stage,
									order,
									...(to.stage === "backlog" ? { autoStart: false } : {}),
								},
							};
						},
						ctx,
					);
					return null;
				},
				promote: ({ card, source }, ctx) =>
					exclusive(board, async () => {
						const row = await boardNow(ctx);
						if (caller.kind !== "person" || caller.person !== row.owner || !endpoint(source).conversation)
							no("errorPeopleOnly");
						await maySend(source, ctx);
						const original = endpoint(source).session;
						const place = await until((await ctx.get(Workspace, { workspace: original })).info, () => true, ctx);
						if (!place.present || place.parent !== row.workspace) no("errorBusy");
						// A sibling would silently lose the parent's local tool restrictions.
						const listing = await ctx.get(ThingsList, { workspace: original, kind: NO_KIND, from: "" });
						const tools = await until(listing.list, () => true, ctx);
						const inherited = await ctx.get(ThingsList, { workspace: row.workspace, kind: NO_KIND, from: "" });
						const expected = (await until(inherited.list, () => true, ctx)).rows.filter(
							(r) => r.implements === AgentTools.name && !r.hidden,
						);
						const live = tools.rows.filter((r) => r.implements === AgentTools.name && !r.hidden);
						if (live.length !== expected.length || expected.some((r) => !live.some((t) => t.thing === r.thing)))
							throw invalid("args", "Promotion cannot preserve session-local tool restrictions.");
						const desk = await store.desk({ board, card }, ctx);
						await changeCard(
							store,
							{ board, card },
							({ body, inner }) => {
								if (body.archived) no("errorArchived");
								if (body.predecessor === source || body.promotion?.source === source) return undefined;
								if (
									desk.ask ||
									desk.retryAt ||
									inner.waiting ||
									body.session !== source ||
									body.stage !== "working" ||
									body.run !== "idle" ||
									body.job ||
									body.asking ||
									body.review ||
									(body.problem && body.problem.kind !== "stalled") ||
									inner.request ||
									body.promotion
								)
									no("errorBusy");
								return { body: { promotion: { source, destination: null } }, inner: { reservation: uuidv7() } };
							},
							ctx,
						);
						return null;
					}),
				start: async ({ card, independent }, ctx) => {
					await start(card, ctx, independent);
					return null;
				},
				comment: async ({ card, text, files, toAgent }, ctx) => {
					const by = await author(ctx);
					const { body } = await cardNow(card, ctx);
					// Never back to who wrote it.
					const mine = caller.kind === "agent" && caller.session === body.session;
					const send = toAgent && !mine && body.session !== null;
					if (send && body.session !== null) await maySend(body.session, ctx);
					if (send && caller.kind === "agent" && (body.rest || (await wakes(card, by, ctx)) >= WAKES))
						no("errorSentBack");
					const notes = send ? await unsent(card, by, ctx) : [];
					if (text.trim() === "" && (files ?? []).length === 0 && notes.length === 0) return null;
					const said = entry(by, "comment", withNotes(text, notes), send ? "pending" : "none");
					await change(
						card,
						() => ({
							...(send && body.rest ? { body: { rest: null, progress: "" } } : {}),
							entries: [said],
							files: files ?? [],
							entryOf: said.id,
						}),
						ctx,
					);
					await sentNotes(card, notes, ctx);
					return null;
				},
				requestChanges: async ({ card, text, files }, ctx) => {
					const by = await author(ctx);
					if (caller.kind !== "person") {
						await leads(ctx);
						// Two agents could go on like this for ever: a person's word starts the count anew.
						if ((await wakes(card, by, ctx)) >= SENDS_BACK) no("errorSentBack");
					}
					const row = await boardNow(ctx);
					const { body } = await cardNow(card, ctx);
					if (body.session !== null) await maySend(body.session, ctx);
					const notes = await unsent(card, by, ctx);
					const said = entry(by, "comment", withNotes(text, notes), body.session === null ? "none" : "pending");
					await change(
						card,
						(now) => {
							if (now.body.stage !== "review") no("errorStage");
							if (now.body.job !== null && (now.body.job.kind !== "pr" || now.body.job.step === "publishing"))
								no("errorBusy");
							return {
								body: { ...moved(now.body, row.statuses, "working"), job: null, problem: null },
								entries: [said],
								files: files ?? [],
								entryOf: said.id,
							};
						},
						ctx,
					);
					await sentNotes(card, notes, ctx);
					await store.setDesk({ board, card, change: { handed: false, note: "", redone: 0 } }, ctx);
					return null;
				},
				tell: async (said, ctx) => {
					await tellLead(said, ctx);
					return null;
				},
				setGuide: async ({ guide }, ctx) => {
					// The default is kept as none, so a better one reaches boards that never changed it.
					const own = guide.trim() === DEFAULT_GUIDE.trim() ? "" : guide;
					await store.setOrchestrator({ board, guide: own }, ctx);
					return null;
				},
				startRun: async ({ title, goal, cards }, ctx) =>
					exclusive(board, async () => {
						await leads(ctx);
						const all = new Map((await store.cardsNow({ board }, ctx)).map((each) => [each.card, each.body]));
						const wanted = [...new Set(cards)];
						for (const id of wanted) {
							const card = all.get(id);
							if (card === undefined) no("errorCard");
							if (card.archived) no("errorArchived");
							// A run may track existing assignments but must never start another worker for one.
							if (
								card.assignee &&
								![...all.values()].some(
									(c) => c.session === card.assignee && c.stage === "working" && !c.archived,
								)
							)
								no("errorBusy");
							if (card.worker !== "agent") no("errorPersonsCard");
						}
						await store.setDesk({ board, card: LEAD, change: { begun: true } }, ctx);
						const id = uuidv7();
						const body = { id, title, goal, cards: wanted, state: "active" as const, startedAt: epochNow() };
						await store.addRun({ board, run: id, body, told: {}, seq: 0 }, ctx);
						for (const card of wanted)
							await change(
								card,
								(now) =>
									now.body.stage === "backlog" && !now.body.assignee
										? { body: { autoStart: true, problem: null } }
										: undefined,
								ctx,
							);
						return id;
					}),
				stopRun: async ({ run }, ctx) => {
					const mine = (await store.runsNow({ board }, ctx)).find((each) => each.run === run);
					if (mine === undefined) return null;
					if (caller.kind !== "person") await leads(ctx);
					if (!(await store.endRun({ board, run, state: "stopped" }, ctx))) return null;
					// Agents at work finish their cards; nothing more starts.
					for (const card of mine.body.cards)
						await change(
							card,
							(now) => (now.body.autoStart ? { body: { autoStart: false } } : undefined),
							ctx,
						).catch(() => undefined);
					return null;
				},
				// Older workers may still have the answer tool. Only an Inbox response can settle a person's question.
				answer: async () => no("errorPeopleOnly"),
				landFor: async ({ card, review }, ctx) => {
					await leads(ctx);
					if (!(await boardNow(ctx)).config.agentsLand) no("errorAgentsLand");
					const { body } = await cardNow(card, ctx);
					if (body.stage !== "review") no("errorStage");

					await landCard(card, await author(ctx), ctx, review);
					return null;
				},
				again: async ({ card }, ctx) => {
					const by = await author(ctx);
					if (caller.kind === "agent" && (await wakes(card, by, ctx)) >= SENDS_BACK) no("errorSentBack");
					await store.setDesk({ board, card, change: { tries: 0, retryAt: 0 } }, ctx);
					await change(
						card,
						({ body }) => {
							if (["land", "pr", "cleanup", "archive"].includes(body.problem?.kind ?? "") && !manages)
								no("errorPeopleOnly");
							return goOn(body, by);
						},
						ctx,
					);
					return null;
				},
				stop: async ({ card }, ctx) => {
					const by = await author(ctx);
					const { body } = await cardNow(card, ctx);
					if (body.job !== null) {
						// Publishing and removing are past the point of no return.
						if (body.job.step === "publishing" || body.job.step === "removing") no("errorBusy");
						await change(
							card,
							(now) =>
								now.body.job === null ||
								now.body.job.since !== body.job?.since ||
								now.body.job.step === "publishing" ||
								now.body.job.step === "removing"
									? undefined
									: {
											body: {
												job: null,
												problem:
													now.body.job.kind === "land"
														? null
														: { kind: now.body.job.kind, text: "Stopped." },
											},
											entries: [event("Stopped what was under way.", by)],
										},
							ctx,
						);
						return null;
					}
					if (body.stage === "done") no("errorStage");
					if (body.session === null) return no("errorNoAgent");
					await maySend(body.session, ctx);
					const session = body.session;
					await runtime.value.host.root(async (root) => {
						await (await root.get(SessionControl, { session: endpoint(session).session })).stop(
							{ conversation: endpoint(session).conversation },
							root,
						);
					}, ctx);
					return null;
				},
				upload: async ({ file, name, mime, offset, data, done }, ctx) => {
					if (offset + data.length > FILE_MAX) no("errorFileSize");
					let id = file;
					if (id === undefined) {
						if (offset !== 0) return no("errorUpload");
						id = uuidv7();
						const at = epochNow();
						await store.addFile(
							{ id, board, card: "", complete: false, at, file: { id, name, mime, size: 0, entry: "", at } },
							ctx,
						);
					}
					const row = await store.file({ id }, ctx);
					if (row === null || row.board !== board || row.complete || row.file.size !== offset)
						return no("errorUpload");
					await box().append(id, data);
					await store.grewFile({ id, size: offset + data.length, complete: done }, ctx);
					return id;
				},

				checklist: ({ card, session, version, action }, ctx) =>
					exclusive(board, async () => {
						// Tasks authenticates the session and authorizes transfers. Never accept a caller-supplied identity.
						if (caller.kind === "person" || caller.kind === "agent") no("errorNotYours");
						const solo = await soloOwner(ctx);
						const { statuses } = await boardNow(ctx);
						const cards = (await store.cardsNow({ board }, ctx)).map((row) => row.body);
						await change(
							card,
							({ body }) => {
								if (!checklistItem(body)) no("errorBusy");
								if ((body.assignmentVersion ?? 0) !== version)
									throw new Error("Already claimed or reassigned; read the current assignment.");
								if (action.kind === "claim") {
									if (solo && solo !== action.assignee)
										throw new Error("This checklist already has a worker.");
									if (body.assignee === action.assignee) throw new Error("Already claimed.");
									return {
										body: {
											assignee: action.assignee,
											assignmentVersion: version + 1,
											assignmentOrder:
												cards.reduce((max, c) => Math.max(max, c.assignmentOrder ?? c.number), 0) + 1,
											...(version > 0 || session === action.assignee ? {} : { delegatedBy: session }),
										},
									};
								}
								const owner = body.assignee ?? solo;
								if (owner && owner !== session) no("errorNotYours");
								if (owner && !activeItems(cards, solo).has(card))
									throw new Error("This assignment is blocked or queued behind another item.");
								if (!unblocked(body, new Map(cards.map((c) => [c.id, c])))) no("errorBlocked");
								// A checklist item has no worktree to land. Publish the evidence and outcome in one revision.
								return {
									body: { ...moved(body, statuses, "done"), summary: action.comment ?? "" },
									entries: [
										...(action.comment ? [entry({ kind: "agent", session }, "comment", action.comment)] : []),
										event("Done."),
									],
								};
							},
							ctx,
						);
						return null;
					}),
				land: async ({ card, review }, ctx) => {
					await landCard(card, await author(ctx), ctx, review);
					return null;
				},
				archive: async ({ card, archived, work: choice }, ctx) => {
					if (!archived) {
						const row = await boardNow(ctx);
						await changeCard(
							store,
							{ board, card },
							({ body }) => {
								// Not after all: the card asked what to do with its work, and stays.
								if (!body.archived)
									return body.problem?.kind === "archive" ? { body: { problem: null } } : undefined;
								// Its session and worktree are gone: an unfinished card starts anew.
								return {
									body: {
										archived: false,
										...(body.stage === "done"
											? {}
											: { ...moved(body, row.statuses, "backlog"), session: null, run: "none" as const }),
									},
									inner: body.stage === "done" ? {} : { judged: 0, request: "", base: "" },
									entries: [event("Restored.", { kind: "board" })],
								};
							},
							ctx,
						);
						return null;
					}
					await change(
						card,
						({ body }) => {
							if (body.job !== null && (body.job.kind !== "pr" || body.job.step === "publishing"))
								no("errorBusy");
							return { body: { job: newJob("archive", choice), problem: null, autoStart: false } };
						},
						ctx,
					);
					return null;
				},
				setResponsible: async ({ card, mine }, ctx) => {
					const by = someone(await author(ctx));
					await change(card, () => ({ body: { responsible: mine ? by : null } }), ctx);
					return null;
				},
				setAtOnce: async ({ atOnce }, ctx) => {
					await store.setAtOnce({ board, atOnce }, ctx);
					return null;
				},
				configure: async ({ config, location, statuses }, ctx) => {
					const row = await boardNow(ctx);
					if (statuses !== undefined) {
						const used = new Set((await store.cardsNow({ board }, ctx)).map((each) => each.body.status));
						const kept = new Map(statuses.map((status) => [status.id, status]));
						const whole =
							["backlog", "working", "review", "done"].every((stage) =>
								statuses.some((status) => status.stage === stage && status.id !== ABANDONED),
							) && kept.get(ABANDONED)?.stage === "done";
						const lost = row.statuses.some(
							(status) => used.has(status.id) && kept.get(status.id)?.stage !== status.stage,
						);
						if (!whole || lost || kept.size !== statuses.length) no("errorStages");
					}
					const placed =
						location === undefined ? row.location : await placedLocation(row.workspace, location, ctx);
					await store.putBoard(
						{ ...row, config: config ?? row.config, location: placed, statuses: statuses ?? row.statuses },
						ctx,
					);
					// A pause stops the agents too.
					if (config?.paused === true && !row.config.paused) {
						const busy = (await store.cardsNow({ board }, ctx)).filter((each) => each.body.run === "busy");
						for (const { card } of busy) await store.setDesk({ board, card, change: { held: true } }, ctx);
						const lead = (await store.orchestrator({ board }, ctx)).session;
						await runtime.value.host.root(async (root) => {
							if (lead !== null)
								await (await root.get(SessionControl, { session: lead })).stop({}, root).catch(() => undefined);
							for (const { body } of busy)
								if (body.session !== null)
									await (await root.get(SessionControl, { session: endpoint(body.session).session }))
										.stop({ conversation: endpoint(body.session).conversation }, root)
										.catch(() => undefined);
						}, ctx);
					}
					// What the pause stopped goes on where it was; anything else stopped stays so.
					if (config?.paused === false && row.config.paused) {
						for (const { card, body } of await store.cardsNow({ board }, ctx)) {
							if ((await store.desk({ board, card }, ctx)).held !== true) continue;
							await store.setDesk({ board, card, change: { held: false } }, ctx);
							if (body.session !== null) await sayAgain(body.session, ctx);
							if (body.stage === "working" && body.session !== null && !body.archived)
								await change(
									card,
									() => ({
										body: { problem: null },
										entries: [entry({ kind: "board" }, "event", RESUMED, "pending")],
									}),
									ctx,
								);
						}
						const { session: lead } = await store.orchestrator({ board }, ctx);
						if (lead !== null && (await store.runsNow({ board }, ctx)).some((run) => run.body.state === "active"))
							await runtime.value.host.root(async (root) => {
								await (await root.get(CardAgent, { session: lead })).say(
									{
										board,
										author: { kind: "plugin", plugin: boardPlugin.name, name: "task board" },
										text: `${RESUMED} Look at the board and do what is yours to do.`,
										pictures: [],
										requestId: `resumed:${epochNow()}`,
									},
									root,
								);
							}, ctx);
					}
					return null;
				},

				waitFor: async ({ conversation, card, reason, text }, ctx) => {
					await change(
						card,
						(now) => {
							reporting(now, conversation);
							if (now.body.stage !== "working" || now.body.job || now.body.asking || now.inner.waiting)
								no("errorStage");
							const progress = `${reason === "paused" ? "Paused" : "Awaiting evidence"}: ${text.trim()}`;
							return { body: { rest: reason, progress }, entries: [event(progress)] };
						},
						ctx,
					);
					return null;
				},
				progress: async ({ conversation, card, text }, ctx) => {
					await change(
						card,
						(now) => {
							reporting(now, conversation);
							return {
								body: { rest: null, progress: text.replace(/\s+/g, " ").trim() },
							};
						},
						ctx,
					);
					return null;
				},
				checkReady: async ({ conversation, card }, ctx) => {
					const row = await cardNow(card, ctx);
					reporting(row, conversation);
					await committed(row, ctx);
					return null;
				},
				ready: async ({ conversation, card, changed, tests, summary, files }, ctx) => {
					const row = await cardNow(card, ctx);
					reporting(row, conversation);
					const state = await committed(row, ctx);
					const { statuses, config } = await boardNow(ctx);
					await store.setDesk(
						{
							board,
							card,
							change: { handed: false, note: "", changed, tests, ask: null, offered: false },
						},
						ctx,
					);
					const said = entry(
						reporter(row),
						"review",
						[changed, `Tests: ${tests}`, summary].filter((part) => part.trim() !== "").join("\n\n"),
					);
					await change(
						card,
						(now) => {
							if (now.body.stage !== "working" && now.body.stage !== "review") no("errorStage");
							return {
								body: {
									...toReview(now.body, statuses),
									review: {
										id: said.id,
										tip: state?.tip ?? "",
										policy: reviewPolicy(config),
										finishOnly: false,
									},
									pr: "",
									summary: [changed, summary].filter((part) => part.trim() !== "").join("\n\n"),
									rest: null,
									progress: "",
								},
								inner: { waiting: false },
								entries: [said],
								files: files ?? [],
								entryOf: said.id,
							};
						},
						ctx,
					);
					return null;
				},
				block: async ({ conversation, card, on }, ctx) => {
					const row = await cardNow(card, ctx);
					reporting(row, conversation);
					const all = [...new Set([...row.body.blockedBy, ...on])];
					await blockers([{ card, on: all }], [], ctx);
					await change(
						card,
						({ body }) => {
							if (body.stage !== "working") no("errorStage");
							return { body: { rest: null, blockedBy: all }, inner: { waiting: true } };
						},
						ctx,
					);
					return null;
				},
				finish: async ({ conversation, card, summary }, ctx) => {
					const row = await cardNow(card, ctx);
					reporting(row, conversation);
					const state = await committed(row, ctx);
					const { config } = await boardNow(ctx);
					// A chat can bring commits that predate this assignment. Only the exact starting tip is exempt.
					if (state && state.ahead > 0 && state.tip !== row.inner.startTip) no("errorUnlanded");
					const said = entry(reporter(row), "comment", summary);
					await change(
						card,
						({ body }) => {
							if (body.job !== null || body.stage === "done") no("errorBusy");
							return {
								body: {
									rest: null,
									summary,
									job: newJob("land"),
									problem: null,
									review: {
										id: said.id,
										tip: state?.tip ?? "",
										policy: reviewPolicy(config),
										finishOnly: true,
									},
								},
								inner: { landedBy: "" },
								entries: [said],
							};
						},
						ctx,
					);
					return null;
				},
				agentLand: async ({ conversation, card, summary }, ctx) => {
					const row = await cardNow(card, ctx);
					reporting(row, conversation);
					const { config, statuses } = await boardNow(ctx);
					if (!config.agentsLand) no("errorAgentsLand");
					const state = await committed(row, ctx);
					const said = entry(reporter(row), "review", summary);
					await change(
						card,
						({ body }) => ({
							body: {
								...toReview(body, statuses),
								review: { id: said.id, tip: state?.tip ?? "", policy: reviewPolicy(config), finishOnly: false },
								pr: "",
								summary,
								rest: null,
								progress: "",
								job: newJob("land"),
							},
							inner: { landedBy: "" },
							entries: [said],
						}),
						ctx,
					);
					return null;
				},
			};
		},
		making: async ({ thing, workspace, input, by }, ctx) => {
			const store = await ctx.get(BoardStore, {});
			const location =
				input.location === undefined
					? // Made together with its place, there is nothing to read there yet: whoever makes both says the folder after.
						await projectFolder(workspace, ctx).catch(() => null)
					: await placedLocation(workspace, input.location, ctx);
			const things = await ctx.get(Things, {});
			const owner = by.kind === "person" ? by.person : await things.owner({}, ctx);
			const alone = await store.addBoard(
				{
					board: thing as BoardId,
					workspace,
					owner,
					location,
					goal: input.goal ?? "",
					config: input.config ?? FIRST_CONFIG,
				},
				ctx,
			);
			if (!alone) no("errorOneBoard");
		},
		/** The rows go; worktrees and branches stay, as they may hold work. */
		deleted: async (thing, ctx) => {
			const store = await ctx.get(BoardStore, {});
			const files = await store.removeBoard({ board: thing as BoardId }, ctx);
			await (await ctx.get(BoardFiles, {})).remove({ files }, ctx);
		},
	});
}
