// The board on a real temporary Pi with real repositories and real sessions (a scripted model): cards and who may do
// what, then a card's whole life: a worktree and session, pictures reaching the agent, the review, landing, cleaning up,
// and what happens when an agent stops without a word, waits for other cards, or work never lands.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type BoardId, BoardKind, type Card, type CardId, FIRST_CONFIG, type NewCard } from "../contract.ts";
import { BoardStore, changeCard } from "../server/store.ts";
import { endpoint } from "../shared/address.ts";
import { currentCard } from "../shared/cards.ts";
import { DEFAULT_GUIDE, orchestratorSection } from "../shared/orchestrator.ts";
import { cardSection } from "../shared/prompt.ts";
import { NS, setupCopy, turnOn } from "./script.ts";

const ROOT = await setupCopy();
/** A 1x1 PNG. */
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

/** Lands right here: only the pull request test has somewhere to publish to. */
const LOCAL = { ...FIRST_CONFIG, publish: "local", worktrees: ".worktrees" } as const;

let t: TestServer;
let folder: string;
let owner: PagePerson;
let project: WorkspaceId;
let board: BoardId;

type Root = Ctx<PiRoamPrincipal>;

function sh(command: string, cwd = folder): string {
	return execFileSync("sh", ["-c", command], { cwd, encoding: "utf8" }).trim();
}

beforeEach(async () => {
	folder = await realpath(await mkdtemp(join(tmpdir(), "kanbanestrator-")));
	sh(
		"git init -q -b main && git config user.name T && git config user.email t@example.com && echo one > a && git add . && git commit -qm first",
	);
	delete process.env.KANBANESTRATOR_HASTE;
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const by = { kind: "person", person: owner.person } as const;
		const input = { folder: ids.folder(folder), machine };
		project = (await makeWorkspace(things, Project, { workspace: pi, name: "Project", input, by }, ctx)).workspace;
		const location = input;
		board = (
			await makeThing(
				things,
				BoardKind,
				{ workspace: project, name: "Board", input: { location, config: LOCAL }, by },
				ctx,
			)
		).thing as BoardId;
	}, context);
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

async function as<T>(who: PagePerson, fn: (ctx: Root) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

async function held(ctx: Root) {
	const ref = await ctx.get(BoardKind.contract, { workspace: project, thing: board });
	return {
		read: withTicks(ref, "read")!,
		write: withTicks(ref, "write")!,
		manage: withTicks(ref, "manage")!,
		settings: withTicks(ref, "settings")!,
	};
}

async function script(answers: readonly string[], workspace = project): Promise<void> {
	await as(owner, async (ctx) => {
		const provider = await testModelProvider(t, { workspace, by: owner, script: answers }, ctx);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const list = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "here" });
		const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the defaults", ctx))).rows;
		const defaults = await ctx.get(SessionDefaultsKind.contract, {
			workspace,
			thing: idOf(SessionDefaultsKind, row!)!,
		});
		await withTicks(defaults, "edit")!.setFields({ model }, ctx);
	});
}

/** What waits in the Inbox now. */
async function waiting(ctx: Root) {
	return (await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 20 }, ctx)).rows;
}

/** The first request in the Inbox whose input says `about`, once it is there. */
async function asked(ctx: Root, about = /./) {
	for (let i = 0; i < 300; i++) {
		const row = (await waiting(ctx)).find((each) => about.test(JSON.stringify(each.input)));
		if (row !== undefined) return row;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`nobody was asked about ${about}`);
}

async function answer(row: { readonly request: string }, value: unknown, ctx: Root) {
	await withTicks(await ctx.get(Request, { request: row.request as never }), "respond")!.answer(
		{ answer: value as never },
		ctx,
	);
}

/** A turn that runs `code` on this test's board. */
const turn = (code: string) => turnOn(board, code);

const plain = (title: string, more: Partial<NewCard> = {}): NewCard => ({ title, begin: "backlog", ...more });

async function waitCard(id: CardId, test: (card: Card) => boolean, what: string): Promise<Card> {
	return as(owner, async (ctx) => {
		const { read } = await held(ctx);
		let last: Card | undefined;
		try {
			const all = await until(
				read.cards,
				(now) => {
					last = now.find((card) => card.id === id);
					return last !== undefined && test(last);
				},
				withAbortSignal(AbortSignal.timeout(30_000), ctx),
			);
			return all.find((card) => card.id === id)!;
		} catch (error) {
			const said = last?.session ? await transcript(last.session) : "";
			throw new Error(`${what}: ${JSON.stringify(last)}\n${said.slice(-3000)}`, { cause: error });
		}
	});
}

async function transcript(key: SessionId): Promise<string> {
	const { session, conversation } = endpoint(key);
	return as(owner, async (ctx) => {
		const agent = await agentOf(session, ctx);
		const main = conversation ?? (await until(agent.main, (key) => key !== null, within("main", ctx)))!;
		const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read")!;
		return JSON.stringify(await feed.entries({ limit: 100, order: "ascending" }, ctx));
	});
}

async function agentOf(session: SessionId, ctx: Root) {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the agent", ctx))).rows;
	return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
}

it("keeps cards in order, refuses circles, and lets a Viewer only read", async () => {
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		const [a, b, c] = await write.create(
			{ cards: [plain("A", { description: "What\nto do" }), plain("B"), plain("C", { blockedBy: ["#1"] })] },
			ctx,
		);
		let cards = await until(read.cards, (now) => now.length === 3, within("three cards", ctx));
		assert.deepEqual(
			cards.map((card) => card.number),
			[1, 2, 3],
		);
		assert.deepEqual(cards.find((card) => card.id === c)?.blockedBy, [a]);
		assert.equal(cards.find((card) => card.id === a)?.excerpt, "What to do");
		await assert.rejects(write.change({ card: a!, change: { blockedBy: [c!] } }, ctx), /errorCycle/);
		await assert.rejects(write.start({ card: c! }, ctx), /errorBlocked/);
		await write.move({ card: c!, status: "backlog", before: a! }, ctx);
		cards = await until(
			read.cards,
			(now) => now.find((card) => card.id === c)!.order < now.find((card) => card.id === a)!.order,
			within("the move", ctx),
		);
		await write.comment({ card: b!, text: "Hello", toAgent: true }, ctx);
		const detail = await read.card({ card: b! }, ctx);
		assert.equal(detail.entries[0]?.text, "Hello");
		await assert.rejects(write.create({ cards: [plain("  ")] }, ctx));
	});
	const ann = await person(t, { name: "Ann", in: [project], role: "viewer" }, context);
	const bob = await person(t, { name: "Bob", in: [project], role: "participant" }, context);
	await as(ann, async (ctx) => {
		const { read, write } = await held(ctx);
		assert.equal(write, undefined);
		await until(read.cards, (now) => now.length === 3, within("Ann's board", ctx));
	});
	await as(bob, async (ctx) => {
		const { read, write, manage, settings } = await held(ctx);
		assert.equal(manage, undefined);
		assert.equal(settings, undefined);
		const [first] = await until(read.cards, (now) => now.length === 3, within("Bob's board", ctx));
		await assert.rejects(write.move({ card: first!.id, status: "done", before: "" }, ctx), /manage/);
	});
});

it("keeps the session in its isolated checkout after landing a reviewed change", async () => {
	await script([
		turn(
			`await ${NS}progress({ board, card: mine.id, text: "Writing b" });
await tools.bash({ command: "echo two > b && git add b && git commit -qm wip && printf shot > shot.txt && mv shot.txt /tmp/kb-shot.txt" });
await ${NS}ready({ board, card: mine.id, changed: "Added b, ran nothing", tests: "Ran them", screenshots: ["/tmp/kb-shot.txt"] }); return 1;`,
		),
		"Offered.",
	]);
	const id = await as(owner, async (ctx) => {
		const { write } = await held(ctx);
		const file = await write.upload(
			{ name: "shot.png", mime: "image/png", offset: 0, data: new Uint8Array(PNG), done: true },
			ctx,
		);
		const [made] = await write.create(
			{ cards: [plain("Add <b>", { description: "See picture", files: [file] })] },
			ctx,
		);
		await write.start({ card: made! }, ctx);
		return made!;
	});
	const offered = await waitCard(id, (card) => card.stage === "review" && card.run === "idle", "the review");
	assert.equal(offered.summary, "Added b, ran nothing");
	assert.equal(offered.problem, null);
	assert.ok(offered.worktree.startsWith(join(folder, ".worktrees/1-add-b")));
	assert.equal(sh("git status --porcelain"), "", "the project folder stays clean");
	const said = await transcript(offered.session!);
	assert.ok(said.includes("Add &lt;b&gt;"));
	assert.ok(said.includes('"type":"image"'), "the picture is in the message itself");

	// The same question is in the Inbox; its answer lands the card.
	await as(owner, async (ctx) => {
		const row = await asked(ctx);
		assert.match(JSON.stringify(row.input), /"changed":"Added b, ran nothing"/);
		await answer(row, { land: true }, ctx);
	});
	const done = await waitCard(id, (card) => card.stage === "done" && card.job === null, "the landing");
	assert.equal(done.problem, null);
	assert.equal(sh("git log --format=%s"), "Add <b>\nfirst");
	assert.equal(sh("cat b"), "two");
	assert.equal(sh("git branch --show-current", offered.worktree), offered.branch);
	assert.equal((await transcript(offered.session!)).match(/pi\.assistant/g)?.length, 2, "landing wakes no agent");
	await as(owner, async (ctx) => {
		const agent = await agentOf(done.session!, ctx);
		await until(agent.location, (at) => at?.folder === offered.worktree, within("the session in its worktree", ctx));
	});
});

it("sends changes back to the agent, flags a silent one without another generation", async () => {
	await script([
		turn(
			`await tools.bash({ command: "echo x > b && git add b && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "First", tests: "Ran them" }); return 1;`,
		),
		"Offered.",
		"I think it is fine.",
		"Really.",
	]);
	const id = await as(owner, async (ctx) => {
		const [made] = await (await held(ctx)).write.create({ cards: [plain("Card", { begin: "now" })] }, ctx);
		return made!;
	});
	await waitCard(id, (card) => card.stage === "review" && card.run === "idle", "the review");
	await as(owner, async (ctx) => (await held(ctx)).write.requestChanges({ card: id, text: "Make it y" }, ctx));
	const stalled = await waitCard(id, (card) => card.problem?.kind === "stalled", "the stall");
	assert.equal(stalled.stage, "working");
	const said = await transcript(stalled.session!);
	assert.ok(said.includes("Make it y"));
	assert.doesNotMatch(said, /You stopped, but the subtask still says/);
	await as(owner, async (ctx) => {
		const row = await asked(ctx, /stopped without offering/);
		assert.match(JSON.stringify(row.input), /"again":true/);
		assert.equal((await waiting(ctx)).length, 1, "the review was closed");
		// "Try again" from the Inbox sets it going.
		await answer(row, { again: true }, ctx);
		await until((await held(ctx)).read.cards, (now) => now[0]?.problem === null, within("it to go on", ctx));
	});
});

it("gives a conflict back to the agent, and archiving asks before unlanded work goes", async () => {
	await script([
		turn(
			`await tools.bash({ command: "echo theirs > a && git commit -qam x" }); await ${NS}ready({ board, card: mine.id, changed: "Changed a", tests: "Ran them" }); return 1;`,
		),
		"Offered.",
		turn(`await ${NS}ready({ board, card: mine.id, changed: "Again", tests: "Ran them" }); return 1;`),
		"Offered again.",
	]);
	const id = await as(owner, async (ctx) => {
		const [made] = await (await held(ctx)).write.create({ cards: [plain("Card", { begin: "now" })] }, ctx);
		return made!;
	});
	const offered = await waitCard(id, (card) => card.stage === "review" && card.run === "idle", "the review");
	sh("echo ours > a && git commit -qam y");
	await as(owner, async (ctx) => (await held(ctx)).manage.land({ card: id, review: offered.review!.id }, ctx));
	await waitCard(id, (card) => card.summary === "Again" && card.run === "idle", "the second offer");
	assert.ok((await transcript(offered.session!)).includes("conflicts in:"));

	await as(owner, async (ctx) => (await held(ctx)).manage.archive({ card: id, archived: true }, ctx));
	const asked = await waitCard(id, (card) => card.problem?.kind === "archive", "the question");
	assert.match(asked.problem!.text, /1 commit/);
	assert.ok(existsSync(asked.worktree));
	await as(owner, async (ctx) => (await held(ctx)).manage.archive({ card: id, archived: true, work: "keep" }, ctx));
	await waitCard(id, (card) => card.archived, "the archive");
	assert.ok(!existsSync(asked.worktree));
	assert.equal(sh(`git show ${asked.branch}:a`), "theirs");
});

it("tells an agent on a board without a project folder that it has no worktree", async () => {
	const workspace = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await script(["Fine."], workspace);
	const session = await t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeThing(
			await ctx.get(Things, {}),
			BoardKind,
			{ workspace, name: "Board", input: {}, by },
			ctx,
		);
		const ref = await ctx.get(BoardKind.contract, { workspace, thing: made.thing as BoardId });
		await withTicks(ref, "write")!.create({ cards: [plain("Errand", { begin: "now" })] }, ctx);
		const started = (now: readonly Card[]) => now[0]?.stage === "working" && now[0].job === null;
		return (await until(withTicks(ref, "read")!.cards, started, within("its start", ctx)))[0]!.session!;
	}, context);
	const said = await transcript(session);
	assert.match(said, /No project folder configured/);
	assert.doesNotMatch(said, /Shared project folder/);
});

it("starts a card once those it waits for have landed, on top of their work", async () => {
	await script([
		turn(
			`await tools.bash({ command: "test ! -f b && echo b > b || cat b > c; git add . && git commit -qm x" });
await ${NS}land({ board, card: mine.id, summary: "Done" }); return 1;`,
		),
		"Landing.",
		turn(
			`await tools.bash({ command: "cat b > c; git add . && git commit -qm x" });
await ${NS}land({ board, card: mine.id, summary: "Done" }); return 1;`,
		),
		"Landing.",
	]);
	const [first, second] = await as(owner, async (ctx) => {
		const { write, settings } = await held(ctx);
		await settings.configure({ config: { ...LOCAL, agentsLand: true, checks: ["test -f b"] } }, ctx);
		return write.create(
			{ cards: [plain("One", { begin: "now" }), plain("Two", { begin: "when-unblocked", blockedBy: ["#1"] })] },
			ctx,
		);
	});
	await waitCard(first!, (card) => card.stage === "done", "the first");
	const done = await waitCard(second!, (card) => card.stage === "done" && card.job === null, "the second");
	assert.equal(done.problem, null);
	assert.equal(sh("cat c"), "b");
	assert.equal(sh("git log --format=%s"), "Two\nOne\nfirst");
});

it("goes on where it was after a restart, in the middle of a start and of a landing", async () => {
	await script([
		turn(
			`await tools.bash({ command: "echo b > b && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "Done", tests: "Ran them" }); return 1;`,
		),
		"Offered.",
	]);
	const id = await as(owner, async (ctx) => {
		const { write, settings } = await held(ctx);
		await settings.configure({ config: { ...LOCAL, setup: ["sleep 2"], checks: ["sleep 2"] } }, ctx);
		return (await write.create({ cards: [plain("Card", { begin: "now" })] }, ctx))[0]!;
	});
	await waitCard(id, (card) => card.job?.step === "setup", "the setup");
	t = await t.restart(context);
	const offered = await waitCard(id, (card) => card.stage === "review" && card.run === "idle", "the review");
	assert.equal((await transcript(offered.session!)).match(/You are the agent for this subtask/g)?.length, 1);
	await as(owner, async (ctx) => (await held(ctx)).manage.land({ card: id, review: offered.review!.id }, ctx));
	await waitCard(id, (card) => card.job?.step === "checking", "the checks");
	t = await t.restart(context);
	const done = await waitCard(id, (card) => card.stage === "done" && card.job === null, "the landing");
	assert.equal(done.problem, null);
	assert.equal(sh("git log --format=%s"), "Card\nfirst");
	assert.ok(existsSync(offered.worktree));
});

it("finishes research against its starting commit when the base no longer includes it", async () => {
	sh("git commit --allow-empty -qm inherited");
	const inherited = sh("git rev-parse HEAD");
	await script([turn(`await ${NS}finish({summary:"Read only"});return 1;`), "Done."]);
	const [id] = await as(owner, async (ctx) => {
		const { write, settings } = await held(ctx);
		// Once the worktree exists, move only the disposable repository's base behind it.
		const setup = [`git -C '${folder}' switch -qc elsewhere && git branch -f main HEAD^`];
		await settings.configure({ config: { ...LOCAL, archiveSessions: true, setup } }, ctx);
		return write.create({ cards: [plain("Research", { begin: "now" })] }, ctx);
	});
	const done = await waitCard(id!, (c) => c.stage === "done" && !c.job, "research completion");
	assert.equal(done.problem, null);
	assert.equal(done.landed, null);
	assert.equal(done.pr, "");
	assert.equal(sh("git log -1 --format=%s main"), "first");
	assert.equal(sh("git rev-parse subtask/1-research"), inherited);
});

it("starts as many as the board allows, in the order people chose, and the next when one gives its place up", async () => {
	await script([
		turn(
			`if (mine.title === "Asks") { await ${NS}ask({ board, card: mine.id, question: "Which?" }); return 1; }
await tools.bash({ command: "until test -e " + ${JSON.stringify(folder)} + "/go-" + mine.number + "; do sleep 0.1; done" });
await ${NS}finish({ board, card: mine.id, summary: "Done" }); return 1;`,
		),
		"Over.",
	]);
	const working = (cards: readonly Card[]) =>
		cards.filter((card) => card.stage === "working").map((card) => card.number);
	const waitBoard = (test: (cards: readonly Card[]) => boolean, what: string) =>
		as(owner, async (ctx) => until((await held(ctx)).read.cards, test, within(what, ctx)));
	const [a, b, c, d] = await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		assert.equal(await until(read.atOnce, () => true, ctx), 3);
		await settings.setAtOnce({ atOnce: 1 }, ctx);
		await until(read.atOnce, (now) => now === 1, within("the limit", ctx));
		return write.create({ cards: [plain("A"), plain("B"), plain("Asks"), plain("D")] }, ctx);
	});
	await as(owner, async (ctx) => {
		const { write } = await held(ctx);
		await write.start({ card: a! }, ctx);
		// No room: queued where it stands. The order in the column decides, not who was queued first.
		await write.start({ card: d! }, ctx);
		await write.move({ card: b!, status: "working", before: "" }, ctx);
		await write.change({ card: c!, change: { autoStart: true } }, ctx);
	});
	const full = await waitBoard((cards) => cards.filter((card) => card.autoStart).length === 3, "three queued");
	assert.deepEqual(working(full), [1]);
	assert.ok(full.every((card) => card.number === 1 || card.stage === "backlog"));
	// Watched all along: never more than one at work.
	let most = 0;
	const watching = new AbortController();
	const watched = as(owner, async (ctx) => {
		const { read } = await held(ctx);
		await until(
			read.cards,
			(cards) => {
				most = Math.max(most, cards.filter((card) => card.stage === "working" && !card.asking).length);
				return false;
			},
			withAbortSignal(watching.signal, ctx),
		).catch(() => undefined);
	});
	sh("touch go-1");
	await waitCard(b!, (card) => card.stage === "working", "the next in order");
	sh("touch go-2");
	// The one that asks gives its place to the last.
	await waitCard(d!, (card) => card.stage === "working", "the last");
	assert.equal((await waitCard(c!, (card) => card.asking, "the question")).stage, "working");
	sh("touch go-4");
	await waitCard(d!, (card) => card.stage === "done", "the end");
	watching.abort();
	await watched;
	assert.equal(most, 1);
});

it("reports each landed result once, even across restart, without a final summary", async () => {
	// Every session has this one script: the orchestrator is the one whose folder is no worktree.
	const lead = (code: string, agent: string) =>
		turn(`if (mine === undefined) { ${code} } else { ${agent} } return 1;`);
	const offer = (name: string) =>
		`await tools.bash({ command: "echo ${name} > " + mine.number + ".txt && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "${name}", tests: "Ran them" });`;
	await script([
		lead(
			`const made = (await ${NS}create({ board, cards: [{ title: "Plain", begin: "backlog" }, { title: "Asks", begin: "backlog" }] })).cards;
await ${NS}run({ board, title: "Both", goal: "Two files", cards: made });`,
			`if (mine.title === "Asks") await ${NS}ask({ board, card: mine.id, question: "Red or blue?" }); else { ${offer("weak")} }`,
		),
		"Over to them.",
		// Told of the offer and the question, together or one after the other.
		lead(
			`for (const c of all) { if (c.stage === "review" && c.summary === "weak") await ${NS}send_back({ board, card: c.id, text: "Better" }); }`,
			offer("good"),
		),
		"Dealt with.",
		lead(
			`for (const c of all) { if (c.stage === "review" && c.summary === "weak") await ${NS}send_back({ board, card: c.id, text: "Better" }); }`,
			"",
		),
		"Fine.",
		"Received the second result.",
	]);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		assert.match((await until(read.orchestrator, () => true, ctx)).guide, /Keep overlapping edits sequential/);
		await write.tell({ id: "one", text: "Make both files" }, ctx);
	});
	const session = await as(
		owner,
		async (ctx) =>
			(await until((await held(ctx)).read.orchestrator, (now) => now.session !== null, within("its session", ctx)))
				.session!,
	);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		await until(
			read.cards,
			(cards) => cards.length === 2 && cards.every((c) => c.run === "idle" && (c.asking || c.stage === "review")),
			within("both decisions", ctx),
		);
		const request = await asked(ctx, /Red or blue/);
		await asked(ctx, /weak/);
		const [question] = (await until(read.cards, () => true, ctx)).filter((c) => c.asking);
		await (await t.client({ kind: "worker", session }, context)).root(async (root) => {
			const ref = await root.get(BoardKind.contract, { workspace: session, thing: board });
			await assert.rejects(
				withTicks(ref, "work")!.answer({ card: question!.id, text: "Red" }, root),
				/Only a person/,
			);
		}, context);
		assert.equal((await asked(ctx, /Red or blue/)).request, request.request);
		await answer(request, { again: false, text: "Blue" }, ctx);
		await write.tell({ id: "judge", text: "Please check both now" }, ctx);
	});
	const [plainCard, asks] = await as(owner, async (ctx) =>
		until(
			(await held(ctx)).read.cards,
			(now) => now.length === 2 && now.every((card) => card.stage === "review" && card.summary === "good"),
			withAbortSignal(AbortSignal.timeout(60_000), ctx),
		),
	);
	assert.equal(plainCard!.responsible?.person, owner.person, "its cards are for who wrote to it first");
	await as(owner, async (ctx) => {
		const { read, manage } = await held(ctx);
		const [run] = await until(read.runs, (now) => now.length === 1, within("the run", ctx));
		assert.equal(run!.state, "active");
		const { entries } = await read.card({ card: asks!.id }, ctx);
		assert.ok(entries.some((each) => each.text === "Blue" && each.author.kind === "person"));
		await asked(ctx, /good/);
		await manage.land({ card: plainCard!.id, review: plainCard!.review!.id }, ctx);
	});
	for (let i = 0; i < 150 && !(await transcript(session)).includes("#1 Plain: done"); i++)
		await new Promise((resolve) => setTimeout(resolve, 100));
	const first = await transcript(session);
	assert.match(first, /#1 Plain: done.*Evidence: Ran them.*Uncertainty:.*Artifact: [a-f0-9]{40}/);
	assert.ok(first.includes(plainCard!.id));
	assert.doesNotMatch(first, /#2 Asks: done/);
	t = await t.restart(context);
	await as(owner, async (ctx) => {
		const { read, manage } = await held(ctx);
		assert.equal((await until(read.runs, (now) => now.length === 1, ctx))[0]!.state, "active");
		await manage.land({ card: asks!.id, review: asks!.review!.id }, ctx);
		await until(read.runs, (now) => now[0]?.state === "done", within("the end", ctx));
	});
	const said = await transcript(session);
	assert.ok(said.includes("Make both files"));
	assert.equal(said.match(/#1 Plain: done/g)?.length, 1);
	assert.equal(said.match(/#2 Asks: done/g)?.length, 1);
	assert.doesNotMatch(said, /The run is over/);
	assert.equal(sh("cat 1.txt 2.txt"), "good\ngood");
	assert.equal(sh("git status --porcelain"), "");
});

it("reports independent work once while a single physical question remains open across restart", async () => {
	await script([
		turn(`if(!mine){
 const cards=(await ${NS}create({board,cards:[{title:"Phone",begin:"backlog"},{title:"Offline",begin:"backlog"}]})).cards;
 await ${NS}run({board,title:"Independent",goal:"Check both",cards});
 }else if(mine.title==="Phone"){
 const {document}=await tools.pi__markdown_documents__document__make({name:"Phone test",markdown:"Check for one notification."});
 await ${NS}ask({board,card:mine.id,question:"What appears on the phone?",artifact:{document,evidence:"Verified offline. "+"x".repeat(500),test:{steps:["Lock phone"],expected:"One notification"}}});
 }
 else await ${NS}finish({board,card:mine.id,summary:"Offline checks passed"});return 1;`),
		"Waiting.",
		"Received B.",
	]);
	const { session, request } = await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		await settings.setAtOnce({ atOnce: 1 }, ctx);
		await write.tell({ id: "both", text: "Check both" }, ctx);
		const { session } = await until(read.orchestrator, (r) => !!r.session, within("lead", ctx));
		const question = await asked(ctx, /on the phone/);
		assert.match(JSON.stringify(question.input), /One notification/);
		await until(
			read.cards,
			(rows) => rows.some((c) => c.title === "Offline" && c.stage === "done"),
			within("B done", ctx),
		);
		for (let n = 0; n < 120 && !(await transcript(session!)).includes("#2 Offline: done"); n++)
			await new Promise((r) => setTimeout(r, 100));
		assert.match(await transcript(session!), /#2 Offline: done/);
		return { session: session!, request: question.request };
	});
	t = await t.restart(context);
	await as(owner, async (ctx) => {
		await new Promise((r) => setTimeout(r, 3200));
		assert.deepEqual(
			(await waiting(ctx)).map((r) => r.request),
			[request],
		);
		const said = await transcript(session);
		assert.equal(said.match(/Results for/g)?.length, 1);
		assert.doesNotMatch(said, /#1 Phone: done/);
	});
});

it("keeps the offered diff pinned and refuses stale direct and Inbox approvals", async () => {
	await script([
		turn(
			`await tools.bash({command:"echo old > b && git add . && git commit -qm old"});await ${NS}ready({board,card:mine.id,changed:"Offered",tests:"Checked"});return 1;`,
		),
		"Waiting.",
		"Preserved.",
	]);
	await as(owner, async (ctx) => {
		const { read, write, manage } = await held(ctx);
		const [card] = await write.create({ cards: [plain("Card", { begin: "now" })] }, ctx);
		const request = await asked(ctx, /Offered/);
		const [offered] = await until(read.cards, (rows) => rows[0]?.stage === "review", ctx);
		await assert.rejects(manage.land({ card: card!, review: "previous" }, ctx), /errorOldChanges/);
		sh("echo new > b && git commit -qam new", offered!.worktree);
		const diff = await read.diff({ card: card! }, ctx);
		assert.equal(diff.to, offered!.review!.tip);
		assert.equal(sh(`git show ${diff.to}:b`), "old");
		await answer(request, { land: true }, ctx);
		await until(
			read.cards,
			(rows) => rows[0]?.stage === "working" && !rows[0].job && !rows[0].review,
			within("superseded", ctx),
		);
		assert.equal(sh("git log -1 --format=%s"), "first");
		assert.equal(sh("cat b", offered!.worktree), "new");
	});
});

it("batches concurrent runs for a busy lead without repeating a shared result", async () => {
	await script([
		turn(`if (mine === undefined) {
			const cards = (await ${NS}create({board, cards:[{title:"First", begin:"backlog"},{title:"Second", begin:"backlog"}]})).cards;
			await ${NS}run({board, title:"First only", goal:"Check one", cards:[cards[0]]});
			await ${NS}run({board, title:"Both", goal:"Check both", cards});
			await tools.bash({command:"until test -e go; do sleep 0.1; done"});
		} else await ${NS}finish({board, card:mine.id, summary:"Checked " + mine.title}); return 1;`),
		"Finished my turn.",
		"Received both.",
	]);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		await write.tell({ id: "one", text: "Check both" }, ctx);
		const { session } = await until(read.orchestrator, (now) => !!now.session, within("lead", ctx));
		try {
			await until(
				read.cards,
				(all) => all.length === 2 && all.every((c) => c.stage === "done"),
				within("both done", ctx),
			);
			await new Promise((resolve) => setTimeout(resolve, 2000));
			assert.doesNotMatch(await transcript(session!), /Results for/);
		} finally {
			sh("touch go");
		}
		await until(
			read.runs,
			(now) => now.length === 2 && now.every((r) => r.state === "done"),
			within("delivered", ctx),
		);
		const said = await transcript(session!);
		assert.equal(said.match(/Results for/g)?.length, 1);
		assert.equal(said.match(/#1 First: done/g)?.length, 1);
		assert.match(said, /#1 First: done.*Checked First.*#2 Second: done.*Checked Second/);
	});
});

it("keeps the orchestrator's powers to it, and stops a run where it is", async () => {
	await script([turn(`if (mine !== undefined) await tools.bash({ command: "sleep 60" }); return 1;`), "Hm."]);
	const cards = await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		await settings.setAtOnce({ atOnce: 1 }, ctx);
		await settings.setGuide({ guide: "Be bold." }, ctx);
		await until(read.orchestrator, (now) => now.guide === "Be bold.", within("the guide", ctx));
		await write.tell({ id: "one", text: "Hello" }, ctx);
		return write.create({ cards: [plain("A"), plain("B")] }, ctx);
	});
	const session = await as(
		owner,
		async (ctx) => (await until((await held(ctx)).read.orchestrator, (now) => now.session !== null, ctx)).session!,
	);
	const asAgent = async <T>(session: SessionId, fn: (ctx: Root) => Promise<T>) =>
		(await t.client({ kind: "worker", session }, context)).root(fn, context);
	const run = await asAgent(session, async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: session, thing: board });
		const work = withTicks(ref, "work")!;
		await assert.rejects(work.landFor({ card: cards[0]! }, ctx), /Automatic board landing is off/);
		return work.startRun({ title: "Run", goal: "", cards }, ctx);
	});
	const first = await waitCard(cards[0]!, (card) => card.stage === "working" && card.run === "busy", "the first");
	assert.equal(endpoint(first.session!).session, session);
	const other = await as(
		owner,
		async (ctx) =>
			(
				await (
					await ctx.get(Workspace, { workspace: project })
				).makeWorkspace!({ kind: SessionWorkspace.name, name: "Other worker", input: {} }, ctx)
			).workspace as SessionId,
	);
	await asAgent(other, async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: other, thing: board });
		await assert.rejects(withTicks(ref, "work")!.startRun({ title: "X", goal: "", cards }, ctx), /lead/);
		await assert.rejects(withTicks(ref, "write")!.requestChanges({ card: cards[1]!, text: "X" }, ctx), /lead/);
	});
	await as(owner, async (ctx) => (await held(ctx)).write.stopRun({ run }, ctx));
	const second = await waitCard(cards[1]!, (card) => !card.autoStart, "the second");
	assert.equal(second.stage, "backlog");
	assert.equal((await waitCard(cards[0]!, () => true, "the first")).run, "busy", "agents at work go on");
});

it("shows what a card changed, sends comments on lines with the request, and keeps what landed", async () => {
	await script([
		turn(
			`await tools.bash({ command: "printf 'one\\ntwo\\nthree\\n' > a && git commit -qam x" }); await ${NS}ready({ board, card: mine.id, changed: "Counted", tests: "Ran them" });`,
		),
		"Over.",
		turn(
			`await tools.bash({ command: "printf 'one\\n2\\nthree\\n' > a && git commit -qam y" }); await ${NS}ready({ board, card: mine.id, changed: "Again", tests: "Ran them" });`,
		),
		"Over.",
	]);
	const [id] = await as(owner, async (ctx) =>
		(await held(ctx)).write.create({ cards: [plain("Count", { begin: "now" })] }, ctx),
	);
	const card = id!;
	await waitCard(card, (now) => now.stage === "review" && now.run === "idle", "the first offer");
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		await until(read.changes, (now) => now[0]?.added === 2, within("the count", ctx));
		const diff = await read.diff({ card }, ctx);
		assert.deepEqual([diff.landed, diff.files.map((file) => file.path)], [false, ["a"]]);
		const { files } = await read.diffFiles({ card, from: diff.from, to: diff.to, paths: ["a", "../b"] }, ctx);
		assert.deepEqual(files, [{ path: "a", oldText: "one\n", newText: "one\ntwo\nthree\n", hidden: "no" }]);
		// Only what a diff of this card names is read: no other object of the repository.
		await assert.rejects(
			read.diffFiles({ card, from: diff.from, to: sh("git rev-parse HEAD^{tree}"), paths: ["a"] }, ctx),
			/errorOldChanges/,
		);
		const on = { card, path: "a", side: "new" as const };
		await write.note({ ...on, id: "n1", line: 2, endLine: 2, quote: "two", text: "A digit" }, ctx);
		await write.note({ ...on, id: "n1", line: 2, endLine: 2, quote: "two", text: "A digit, please" }, ctx);
		await until(read.notes, (now) => now.length === 1 && now[0]!.text === "A digit, please", within("the note", ctx));
		await write.requestChanges({ card, text: "" }, ctx);
		await until(read.notes, (now) => now[0]!.sent, within("it to be sent", ctx));
		const { entries } = await read.card({ card }, ctx);
		assert.equal(
			entries.find((entry) => entry.kind === "comment")?.text,
			"**`a:2`**\n```\ntwo\n```\nA digit, please",
		);
		await assert.rejects(
			write.note({ ...on, id: "n1", line: 1, endLine: 1, quote: "one", text: "Changed" }, ctx),
			/errorNote/,
		);
	});
	const again = await waitCard(card, (now) => now.summary === "Again" && now.run === "idle", "the second offer");
	assert.ok((await transcript(again.session!)).includes("A digit, please"));
	await as(owner, async (ctx) => (await held(ctx)).manage.land({ card, review: again.review!.id }, ctx));
	await waitCard(card, (now) => now.stage === "done" && now.job === null, "the landing");
	await as(owner, async (ctx) => {
		const { read } = await held(ctx);
		const diff = await read.diff({ card }, ctx);
		assert.equal(diff.landed, true);
		const { files } = await read.diffFiles({ card, from: diff.from, to: diff.to, paths: ["a"] }, ctx);
		assert.equal(files[0]!.newText, "one\n2\nthree\n");
	});
});

it("abandons a card: its agent stops, its work stays on its branch, and taking it up goes on from there", async () => {
	await script([
		turn(`if (mine.title === "Try") await tools.bash({ command: "echo half > half.txt; sleep 100" }); return 1;`),
		"Hm.",
	]);
	const [id, next, idea] = await as(owner, async (ctx) =>
		(await held(ctx)).write.create(
			{
				cards: [
					plain("Try", { begin: "now" }),
					plain("Next", { blockedBy: ["#1"], begin: "when-unblocked" }),
					plain("Idea"),
				],
			},
			ctx,
		),
	);
	const working = await waitCard(id!, (card) => card.run === "busy" && card.worktree !== "", "the start");
	for (let i = 0; i < 200 && !existsSync(join(working.worktree, "half.txt")); i++)
		await new Promise((resolve) => setTimeout(resolve, 50));
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		const { statuses } = await until(read.info, () => true, ctx);
		assert.equal(statuses.at(-1)!.id, "abandoned");
		await write.move({ card: id!, status: "abandoned", before: "" }, ctx);
	});
	const over = await waitCard(id!, (card) => card.status === "abandoned" && card.job === null, "the end");
	assert.deepEqual(
		[over.stage, over.landed, over.branch, over.problem, over.archived],
		["done", null, "", null, false],
	);
	assert.ok(!existsSync(working.worktree));
	assert.equal(sh(`git show ${working.branch}:half.txt`), "half");
	assert.equal(sh("git log --oneline main | wc -l"), "1");
	await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		const { entries } = await read.card({ card: id! }, ctx);
		assert.deepEqual(
			entries.slice(-2).map((entry) => entry.text),
			["Abandoned.", `Its work is on the branch ${working.branch}.`],
		);
		// What waited for it was not unblocked by giving it up.
		assert.equal((await waitCard(next!, () => true, "the next")).stage, "backlog");
		await assert.rejects(write.move({ card: id!, status: "done", before: "" }, ctx), /errorStage/);
		const { statuses } = await until(read.info, () => true, ctx);
		await assert.rejects(
			settings.configure({ statuses: statuses.filter((status) => status.id !== "abandoned") }, ctx),
			/errorStages/,
		);
		// An idea nobody started goes and comes back as easily.
		await write.move({ card: idea!, status: "abandoned", before: "" }, ctx);
		await waitCard(idea!, (card) => card.status === "abandoned" && card.job === null, "the idea");
		await write.move({ card: idea!, status: "backlog", before: "" }, ctx);
		await write.move({ card: id!, status: "backlog", before: "" }, ctx);
		await write.change({ card: id!, change: { title: "Try again" } }, ctx);
		await write.start({ card: id! }, ctx);
	});
	const again = await waitCard(id!, (card) => card.session !== null && card.worktree !== "", "it to go on");
	assert.notEqual(again.session, working.session);
	assert.equal(again.branch, working.branch, "resume the saved branch even after a rename");
	assert.ok(existsSync(join(again.worktree, "half.txt")));
});

it("allows a requested lead note after review is already visible", async () => {
	const lead = (code: string, agent: string) =>
		turn(`if (mine === undefined) { ${code} } else { ${agent} } return 1;`);
	await script([
		lead(
			`const made = (await ${NS}create({ board, cards: [{ title: "One", begin: "backlog" }], models: [{ model: "faux-1" }] })).cards;
await ${NS}run({ board, title: "One", goal: "A file", cards: made });`,
			`await tools.bash({ command: "echo x > x && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "Did x", tests: "Ran them" });`,
		),
		"Over to it.",
		lead(`await ${NS}hand_over({ board, card: all[0].id, line: "Broke it, the test caught it." });`, ""),
		"Handed over.",
	]);
	await as(owner, async (ctx) => (await held(ctx)).write.tell({ id: "one", text: "Make a file" }, ctx));
	await as(owner, async (ctx) => {
		const { read, manage } = await held(ctx);
		await asked(ctx, /Did x/);
		await (await held(ctx)).write.tell({ id: "annotate", text: "Check this change" }, ctx);
		const [desk] = await until(read.desks, (now) => now[0]?.handed === true, within("the hand-over", ctx));
		assert.equal(desk!.note, "Broke it, the test caught it.");
		assert.equal(desk!.model, "faux-1");
		assert.equal(desk!.nudges, 0);
		const row = await asked(ctx, /Broke it/);
		assert.match(JSON.stringify(row.input), /"changed":"Did x".*"lead":"Broke it, the test caught it\."/);
		const [card] = await until(read.cards, () => true, ctx);
		await manage.land({ card: card!.id, review: card!.review!.id }, ctx);
		await until(read.runs, (now) => now[0]?.state === "done", within("the end", ctx));
		// Landed another way: nobody is asked any more.
		const inbox = await ctx.get(RequestInbox, {});
		for (let left = 1; left > 0; ) left = (await inbox.actionablePage({ limit: 10 }, ctx)).rows.length;
	});
});

it("routes review directly and never wakes an idle lead", async () => {
	process.env.KANBANESTRATOR_HASTE = "50";
	await script([
		turn(
			`if (mine === undefined) { const made = (await ${NS}create({ board, cards: [{ title: "One", begin: "backlog" }] })).cards; await ${NS}run({ board, title: "One", goal: "A file", cards: made }); }
else { await tools.bash({ command: "echo x > x && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "Did x", tests: "Ran them" }); } return 1;`,
		),
		"I will look at it later.",
	]);
	await as(owner, async (ctx) => (await held(ctx)).write.tell({ id: "one", text: "Make a file" }, ctx));
	await as(owner, async (ctx) => {
		const { read } = await held(ctx);
		await asked(ctx, /Did x/);
		const { session } = await until(read.orchestrator, () => true, ctx);
		await new Promise((resolve) => setTimeout(resolve, 1300));
		assert.equal((await waiting(ctx)).length, 1);
		assert.doesNotMatch(await transcript(session!), /stands still|offered for review/);
	});
});

it("replaces the Inbox review when a person sends a card back", async () => {
	const lead = (code: string, agent: string) =>
		turn(`if (mine === undefined) { ${code} } else { ${agent} } return 1;`);
	const offer = `await tools.bash({ command: "echo x >> x && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "Did x", tests: "Ran them" });`;
	const pass = `await ${NS}hand_over({ board, card: all[0].id, line: "Fine." });`;
	await script([
		lead(
			`const made = (await ${NS}create({ board, cards: [{ title: "One", begin: "backlog" }] })).cards;
await ${NS}run({ board, title: "One", goal: "A file", cards: made });`,
			offer,
		),
		"Over to it.",
		lead(pass, offer),
		"Done.",
		lead(pass, offer),
		"Done.",
	]);
	await as(owner, async (ctx) => (await held(ctx)).write.tell({ id: "one", text: "Make a file" }, ctx));
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		const first = await asked(ctx, /Did x/);
		const [card] = await until(read.cards, (now) => now[0]?.run === "idle", within("idle", ctx));
		await write.requestChanges({ card: card!.id, text: "Once more" }, ctx);
		for (let i = 0; i < 200; i++) {
			const rows = await waiting(ctx);
			if (rows.length === 1 && rows[0]!.request !== first.request) {
				assert.match(JSON.stringify(rows[0]!.input), /Did x/);
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		assert.fail("No replacement review");
	});
});

for (const drift of [false, "head", "base"])
	it(
		drift
			? `preserves an unreviewed GitHub ${drift} without merging or republishing`
			: "offers a pull request with its checks, sends red ones back by itself, and merges what a person approved",
		async () => {
			process.env.KANBANESTRATOR_HASTE = "50";
			// No GitHub: `origin` is a repository beside, and `gh` a script that answers from a file and merges there.
			const beside = await realpath(await mkdtemp(join(tmpdir(), "board-gh-")));
			const path = process.env.PATH;
			const check = (conclusion: string) => ({
				baseRefOid: "a".repeat(40),
				state: "OPEN",
				mergeCommit: null,
				reviewDecision: "",
				statusCheckRollup: [{ status: "COMPLETED", conclusion }],
			});
			const says = (state: object) => writeFile(join(beside, "state.json"), JSON.stringify(state));
			try {
				await mkdir(join(beside, "bin"));
				await writeFile(
					join(beside, "bin/gh"),
					`#!/bin/sh
echo "$@" >> "${beside}/calls"
case "$2" in
create) touch "${beside}/made"; echo https://github.com/acme/demo/pull/7 ;;
checks) echo "test fail 3s"; exit 1 ;;
merge)
  git -C "${beside}/origin.git" update-ref refs/heads/main refs/heads/subtask/1-card
  printf '{"state":"MERGED","mergeCommit":{"oid":"%s"},"reviewDecision":"","statusCheckRollup":[]}' "$(git -C "${beside}/origin.git" rev-parse main)" > "${beside}/state.json" ;;
view) case "$*" in *url,state*) test -e "${beside}/made" && echo '{"url":"https://github.com/acme/demo/pull/7","state":"OPEN"}' ;; *) sed "s/^{/{\\"headRefOid\\":\\"$(git -C '${beside}/origin.git' rev-parse refs/heads/subtask/1-card)\\",\\"baseRefName\\":\\"main\\",\\"headRefName\\":\\"subtask\\/1-card\\",/" "${beside}/state.json" ;; esac ;;
esac
`,
				);
				await chmod(join(beside, "bin/gh"), 0o755);
				process.env.PATH = `${beside}/bin:${path}`;
				sh(
					`git init -q --bare "${beside}/origin.git" && git config url."${beside}/origin.git".insteadOf https://github.com/acme/demo.git && git remote add origin https://github.com/acme/demo.git && git push -q origin main`,
				);
				await says(check("FAILURE"));
				await script([
					turn(
						`await tools.bash({ command: "echo b > b && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "Did b", tests: "Ran them" }); return 1;`,
					),
					"Offered.",
					turn(
						`await tools.bash({ command: "until grep -q SUCCESS ${beside}/state.json; do sleep 0.1; done; echo c > c && git add . && git commit -qm y" }); await ${NS}ready({ board, card: mine.id, changed: "Did b and c", tests: "Ran them" }); return 1;`,
					),
					"Offered again.",
				]);
				const id = await as(owner, async (ctx) => {
					const { write, settings } = await held(ctx);
					await settings.configure({ config: { ...LOCAL, publish: "pr" } }, ctx);
					return (await write.create({ cards: [plain("Card", { begin: "now" })] }, ctx))[0]!;
				});
				await as(owner, async (ctx) => {
					const { read } = await held(ctx);
					await until(read.desks, (now) => now[0]?.redone === 1, within("the red checks", ctx));
					assert.equal((await waiting(ctx)).length, 0, "nobody hears of red checks at first");
					await says(check("SUCCESS"));
					const row = await asked(ctx);
					assert.match(JSON.stringify(row.input), /"changed":"Did b and c".*pull\/7.*"checks":"passing"/);
					const [card] = await until(read.cards, () => true, ctx);
					assert.ok((await transcript(card!.session!)).includes("test fail 3s"));
					assert.doesNotMatch(sh(`cat "${beside}/calls"`), /pr merge/, "nothing lands before a person says so");
					assert.match(JSON.stringify(row.input), /"base":"a{40}"/);
					if (drift === "base") await says({ ...check("SUCCESS"), baseRefOid: "b".repeat(40) });
					if (drift === "head") sh(`git -C "${beside}/origin.git" update-ref refs/heads/subtask/1-card main`);
					await answer(row, { land: true }, ctx);
				});
				if (drift) {
					await waitCard(id, (c) => c.stage === "working" && !c.job && !c.review, "fresh review required");
					assert.doesNotMatch(sh(`cat "${beside}/calls"`), /pr merge/);
					if (drift === "head")
						assert.equal(
							sh(`git -C "${beside}/origin.git" rev-parse refs/heads/subtask/1-card`),
							sh("git rev-parse main"),
						);
					return;
				}
				const done = await waitCard(id, (card) => card.stage === "done" && card.job === null, "the merge");
				assert.equal(done.problem, null);
				assert.equal(done.pr, "https://github.com/acme/demo/pull/7");
				assert.equal(sh(`grep -c '^pr create' "${beside}/calls"`), "1", "revisions use the same open PR");
				assert.equal(sh("git branch --show-current", join(folder, ".worktrees/1-card")), "subtask/1-card");
				assert.equal(sh("git rev-parse main"), done.landed?.commit, "the base came home");
				assert.equal(sh(`git -C "${beside}/origin.git" branch --list 'subtask/*'`), "");
				assert.match(sh(`grep merge "${beside}/calls"`), /--squash --match-head-commit [0-9a-f]{40}/);
			} finally {
				process.env.PATH = path;
				await rm(beside, { recursive: true, force: true });
			}
		},
	);

/** An answer no provider can give: the run fails. */
const BROKEN = "\u0001call broken {";

it("sets an agent going again by itself after its run failed, and tells people only once that didn't help", async () => {
	process.env.KANBANESTRATOR_HASTE = "300";
	await script([
		turn(`await tools.bash({ command: "echo b > b && git add . && git commit -qm x" }); return 1;`),
		BROKEN,
		turn(`await ${NS}ready({ board, card: mine.id, changed: "Did b", tests: "Ran them" }); return 1;`),
		"Offered.",
	]);
	const id = await as(
		owner,
		async (ctx) => (await (await held(ctx)).write.create({ cards: [plain("Card", { begin: "now" })] }, ctx))[0]!,
	);
	// Its failures repeat: the faux model's broken answer never counts as one.
	const failed = await waitCard(id, (card) => card.problem?.kind === "agent", "the failure");
	assert.equal(failed.stage, "working");
	const { entries } = await as(owner, async (ctx) => (await held(ctx)).read.card({ card: id }, ctx));
	assert.deepEqual(
		entries.flatMap((each) => /Trying again in .* \((\d) of 3\)/.exec(each.text)?.[1] ?? []),
		["1", "2", "3"],
	);
	assert.ok((await transcript(failed.session!)).includes("cut off by an error outside your work"));
	// It goes on trying after that too: a plan's limit ends some time.
	await as(owner, async (ctx) => {
		await until((await held(ctx)).read.desks, (now) => (now[0]?.tries ?? 0) >= 5, within("the later tries", ctx));
	});
});

it("stops its agents when it is paused, and resuming sets them going where they were", async () => {
	await script([
		turn(
			`await tools.bash({ command: "until test -e " + ${JSON.stringify(folder)} + "/go; do sleep 0.1; done" }); return 1;`,
		),
		turn(
			`await tools.bash({ command: "echo b > b && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "Did b", tests: "Ran them" }); return 1;`,
		),
		"Offered.",
	]);
	const id = await as(
		owner,
		async (ctx) => (await (await held(ctx)).write.create({ cards: [plain("Card", { begin: "now" })] }, ctx))[0]!,
	);
	await waitCard(id, (card) => card.run === "busy" && card.job === null, "the work");
	const { session } = await waitCard(id, () => true, "its session");
	// Written while the agent is in the middle of something: it hasn't read this when the pause comes.
	await as(owner, async (ctx) => {
		const agent = await agentOf(session!, ctx);
		const main = (await until(agent.main, (key) => key !== null, within("main", ctx)))!;
		const talk = withTicks(await ctx.get(AgentConversation, { session: session!, conversation: main }), "send")!;
		await talk.submit({ parts: ["Median too"], whenBusy: "steer", requestId: "one" }, ctx);
	});
	const pause = (paused: boolean) =>
		as(owner, async (ctx) => (await held(ctx)).settings.configure({ config: { ...LOCAL, paused } }, ctx));
	await pause(true);
	const stopped = await waitCard(id, (card) => card.run === "stopped", "the stop");
	assert.equal(stopped.problem, null, "a pause is nobody's to sort out");
	sh("touch go");
	await pause(false);
	const offered = await waitCard(id, (card) => card.stage === "review" && card.run === "idle", "the review");
	const said = await transcript(offered.session!);
	assert.ok(said.includes("The board was paused and goes on now"));
	assert.equal(said.match(/"Median too"/g)?.length, 1, "what a person wrote gets there, once");
});

it("routes a dead dependency to the person without waking the lead", async () => {
	process.env.KANBANESTRATOR_HASTE = "20";
	await script([
		turn(
			`const made = (await ${NS}create({ board, cards: [{ title: "One", begin: "backlog" }, { title: "Two", begin: "backlog", blockedBy: ["#1"] }] })).cards; await ${NS}run({ board, title: "Both", goal: "Two", cards: [made[1]] }); return 1;`,
		),
		"I wait.",
	]);
	await as(owner, async (ctx) => (await held(ctx)).write.tell({ id: "one", text: "Do both" }, ctx));
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		// Card 1 isn't queued, so card 2 waits for nothing that will ever happen.
		const cards = await until(
			read.cards,
			(now) => now.some((card) => card.problem?.kind === "stalled"),
			within("a person's turn", ctx),
		);
		const two = cards.find((card) => card.title === "Two")!;
		assert.match(two.problem!.text, /it waits for #1, and it isn't queued/);
		const { session } = await until(read.orchestrator, () => true, ctx);
		assert.doesNotMatch(await transcript(session!), /nothing of it runs/);
		await write.stopRun({ run: (await until(read.runs, () => true, ctx))[0]!.id }, ctx);
	});
});

it("delivers distinct peer updates without a quota and never wakes the sender", async () => {
	const each = `for (let i = 0; i < 12; i++) await ${NS}comment({ board, card: all.find((c) => c.title === "One").id, text: "Go " + i, toAgent: true });`;
	await script([
		turn(`if (mine !== undefined) { try { ${each} } catch (error) { return String(error); } } return 1;`),
		"Over.",
	]);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		const [one] = await write.create({ cards: [plain("One", { begin: "now" })] }, ctx);
		await waitCard(one!, (card) => card.session !== null, "its session");
		await write.create({ cards: [plain("Two", { begin: "now" })] }, ctx);
		await until(
			read.cards,
			(now) => now.some((card) => card.title === "Two" && card.run === "idle" && card.job === null),
			within("the other", ctx),
		);
		const { entries } = await read.card({ card: one! }, ctx);
		const sent = entries.filter((e) => e.author.kind === "agent" && e.delivery !== "none");
		assert.equal(sent.length, 12);
		assert.equal(new Set(sent.map((e) => e.text)).size, 12);
		assert.equal(entries.filter((e) => e.author.kind === "agent" && e.delivery === "none").length, 12);
	});
});

it("passes a question on with its options, and gives the agent the answer", async () => {
	const lead = (code: string, agent: string) =>
		turn(`if (mine === undefined) { ${code} } else { ${agent} } return 1;`);
	await script([
		lead(
			`const made = (await ${NS}create({ board, cards: [{ title: "One", begin: "backlog" }] })).cards;
await ${NS}run({ board, title: "One", goal: "A file", cards: made });`,
			`await ${NS}ask({ board, card: mine.id, question: "Which color?", options: ["Red", "Blue"], recommended: 1, because: "It is calmer.", more: "Both exist already." });`,
		),
		"Over.",
		lead(
			`await ${NS}hand_over({ board, card: all[0].id, line: "A matter of taste. I'd take blue." });`,
			`await ${NS}finish({ board, card: mine.id, summary: "Blue it is" });`,
		),
		"Over.",
	]);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		await write.tell({ id: "one", text: "Pick a color" }, ctx);
		await until(read.cards, (now) => now[0]?.asking === true, within("the question", ctx));
		const row = await asked(ctx);
		const said = row.input as { line: string; options: string[]; recommended: number; more: string };
		assert.deepEqual([said.line, said.options, said.recommended], ["Which color?", ["Red", "Blue"], 1]);
		assert.match(said.more, /Both exist already/);
		await answer(row, { again: false, text: "Blue" }, ctx);
		const [card] = await until(read.cards, (now) => now[0]?.stage === "done", within("the end", ctx));
		const talk = await transcript(card!.session!);
		assert.ok(talk.includes("Blue"));
		assert.equal((await waiting(ctx)).length, 0);
	});
});

it("creates sessions only for requested starts, even on a board without a lead", async () => {
	await script([turn(`await ${NS}finish({ board, card: mine.id, summary: "Done" }); return 1;`), "Over."]);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		const [one, two] = await write.create({ cards: [plain("One"), plain("Two", { blockedBy: ["#1"] })] }, ctx);
		await write.start({ card: one! }, ctx);
		const done = await waitCard(one!, (card) => card.stage === "done" && card.job === null, "the first");
		assert.ok(done.session);
		const children = (await ctx.get(Workspace, { workspace: project })).children;
		assert.deepEqual(
			(await until(children, () => true, ctx)).rows.map((r) => r.name),
			["One"],
		);
		assert.ok(!(await until(read.desks, () => true, ctx)).some((d) => d.card === two && d.seat));
		await write.start({ card: two! }, ctx);
		const next = await waitCard(two!, (c) => c.stage === "done", "the second");
		assert.ok(next.session && next.session !== done.session);
	});
});

it("delivers unrelated Inbox requests while another session is archived and retries on restore", async () => {
	await script([
		callAnswer("codemode", { code: `return await ${NS}wait_for({reason:"evidence",text:"Waiting"});` }),
		"Waiting.",
	]);
	await as(owner, async (ctx) => {
		const { write } = await held(ctx);
		const ids = await write.create({ cards: [plain("Old", { begin: "now" }), plain("Live", { begin: "now" })] }, ctx);
		const [old] = await Promise.all(
			ids.map((id) => waitCard(id, (c) => c.rest === "evidence" && c.run === "idle", "parked")),
		);
		const move = withTicks(await ctx.get(Workspace, { workspace: project }), "move")!;
		const workspace = old!.session!;
		await move.archiveWorkspace({ workspace, archived: true }, ctx);
		await t.host.root(async (root) => {
			const store = await root.get(BoardStore, {});
			for (const card of ids)
				await changeCard(
					store,
					{ board, card },
					({ body }) => ({ body: { problem: { kind: "stalled", text: `Check ${body.title}` } } }),
					root,
				);
		}, context);
		const live = await asked(ctx, /Check Live/);
		assert.equal((await waiting(ctx)).length, 1);
		await move.archiveWorkspace({ workspace, archived: false }, ctx);
		await asked(ctx, /Check Old/);
		assert.equal((await waiting(ctx)).filter((r) => r.request === live.request).length, 1);
	});
});

it("keeps to one number of agents over all boards, and rests while its place is archived", async () => {
	await script([turn(`if (mine !== undefined) await tools.bash({ command: "sleep 60" }); return 1;`), "Hm."]);
	const other = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const location = { folder: ids.folder(folder), machine };
		// Below the first project, so it has the same model.
		const place = await makeWorkspace(
			things,
			Project,
			{ workspace: project, name: "Other", input: location, by },
			ctx,
		);
		const input = { location, config: { ...LOCAL, worktrees: ".more" } };
		const made = await makeThing(things, BoardKind, { workspace: place.workspace, name: "Board", input, by }, ctx);
		return { workspace: place.workspace, board: made.thing as BoardId };
	}, context);
	await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		await settings.setAtOnceAll({ atOnce: 2 }, ctx);
		const there = await ctx.get(BoardKind.contract, { workspace: other.workspace, thing: other.board });
		await until(withTicks(there, "read")!.atOnceAll, (now) => now === 2, within("the limit", ctx));
		await write.create({ cards: [plain("A", { begin: "now" }), plain("B", { begin: "now" })] }, ctx);
		await until(read.cards, (now) => now.filter((card) => card.stage === "working").length === 2, within("two", ctx));
		await withTicks(there, "write")!.create({ cards: [plain("C", { begin: "now" })] }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 3_000));
		const [c] = await until(withTicks(there, "read")!.cards, () => true, ctx);
		assert.equal(c!.stage, "backlog", "no room anywhere");
		const place = await ctx.get(Workspace, { workspace: project });
		await withTicks(place, "move")!.archiveWorkspace({ workspace: other.workspace, archived: true }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 3_000));
		await settings.setAtOnceAll({ atOnce: 5 }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 3_000));
		await withTicks(place, "move")!.archiveWorkspace({ workspace: other.workspace, archived: false }, ctx);
		const back = await ctx.get(BoardKind.contract, { workspace: other.workspace, thing: other.board });
		const now = await until(withTicks(back, "read")!.cards, () => true, ctx);
		assert.equal(now[0]!.stage, "backlog", "nothing started while it was away");
		await until(
			withTicks(back, "read")!.cards,
			(cards) => cards[0]!.stage === "working",
			within("it to go on once it is back", ctx),
		);
	});
});

it("tries a lead again whose run failed, then asks a person, as often as that is needed", async () => {
	process.env.KANBANESTRATOR_HASTE = "300";
	await script([BROKEN]);
	await as(owner, async (ctx) => {
		await (await held(ctx)).write.tell({ id: "one", text: "Go" }, ctx);
		const row = await asked(ctx, /run failed/);
		assert.match(JSON.stringify(row.input), /"title":"Lead"/);
		await answer(row, { again: true }, ctx);
		// It fails all the same: that is another question, not the old one over again.
		for (let i = 0; i < 200 && (await waiting(ctx)).length > 0; i++)
			await new Promise((resolve) => setTimeout(resolve, 50));
		const next = await asked(ctx, /run failed/);
		assert.notEqual(next.request, row.request);
		assert.equal((await waiting(ctx)).length, 1);
	});
});

it("does not restart an idle lead", async () => {
	process.env.KANBANESTRATOR_HASTE = "50";
	await script(["I had a look around."]);
	await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		await settings.setGoal({ goal: "Something" }, ctx);
		await write.tell({ id: "one", text: "Go" }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 2000));
		assert.equal((await waiting(ctx)).length, 0);
		const { session } = await until(read.orchestrator, () => true, ctx);
		assert.doesNotMatch(await transcript(session!), /nothing of this task is under way/);
	});
});

it("merges locally where there is no GitHub, once a person approved, whatever the board would like", async () => {
	await script([
		turn(
			`await tools.bash({ command: "echo b > b && git add . && git commit -qm x" }); await ${NS}ready({ board, card: mine.id, changed: "Did b", tests: "Ran them" }); return 1;`,
		),
		"Offered.",
	]);
	await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		await settings.configure({ config: { ...LOCAL, publish: "pr" } }, ctx);
		await write.create({ cards: [plain("Card", { begin: "now" })] }, ctx);
		const row = await asked(ctx);
		assert.equal(sh("git log --format=%s main"), "first", "nothing lands before a person says so");
		await answer(row, { land: true }, ctx);
		const [card] = await until(read.cards, (now) => now[0]?.stage === "done", within("the merge", ctx));
		assert.equal(card!.pr, "");
		assert.equal(sh("git log --format=%s main"), "Card\nfirst");
	});
});

it("says so when the repository's checkout hook fails, and runs it again on the next try", async () => {
	await script([turn(`await ${NS}finish({ board, card: mine.id, summary: "Done" }); return 1;`), "Over."]);
	sh(
		`mkdir hooks && printf '#!/bin/sh\\necho ran >> "${folder}/hook.log"\\ntest -e "${folder}/fixed" || { echo "no pnpm here" >&2; exit 3; }\\n' > hooks/post-checkout && chmod +x hooks/post-checkout && git config core.hooksPath "${folder}/hooks"`,
	);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		await write.create({ cards: [plain("Card", { begin: "now" })] }, ctx);
		const row = await asked(ctx, /Making the worktree failed/);
		assert.match(JSON.stringify(row.input), /no pnpm here/);
		assert.equal(sh("git worktree list | wc -l"), "1");
		sh("touch fixed");
		await answer(row, { again: true }, ctx);
		await until(read.cards, (now) => now[0]?.stage === "done", within("the end", ctx));
		assert.equal(sh("wc -l < hook.log"), "2");
	});
});

it("parks an external wait, releases capacity and resumes on person input", async () => {
	await script([
		callAnswer("codemode", { code: `return await ${NS}wait_for({reason:"evidence",text:"Locked phone"});` }),
		"Waiting.",
		callAnswer("codemode", { code: `return await ${NS}finish({summary:"Observed"});` }),
		"Done.",
	]);
	await as(owner, async (ctx) => {
		const { write, settings } = await held(ctx);
		await settings.setAtOnce({ atOnce: 1 }, ctx);
		const [id, other] = await write.create(
			{ cards: [plain("First", { begin: "now" }), plain("Second", { begin: "now" })] },
			ctx,
		);
		for (const card of [id!, other!])
			await waitCard(card, (c) => c.rest === "evidence" && c.run === "idle", "parked");
		assert.equal((await waiting(ctx)).length, 0);
		await write.comment({ card: id!, text: "Evidence received", toAgent: true }, ctx);
		await waitCard(id!, (c) => c.stage === "done", "resumed");
		assert.equal((await waiting(ctx)).length, 0);
	});
});

it("dismissal parks the question without inventing an operator decision", async () => {
	await script([turn(`await ${NS}ask({board,card:mine.id,question:"Is the phone locked?"});return 1;`), "Waiting."]);
	await as(owner, async (ctx) => {
		const { write } = await held(ctx);
		const [id] = await write.create({ cards: [plain("Lock", { begin: "now" })] }, ctx);
		const { request } = await asked(ctx, /Is the phone locked/);
		await withTicks(await ctx.get(Request, { request: request as never }), "respond")!.decline({}, ctx);
		const card = await waitCard(id!, (c) => c.rest === "paused" && c.run === "idle", "parked after dismissal");
		assert.equal(card.asking, false);
		assert.equal(card.problem, null);
		assert.doesNotMatch(await transcript(card.session!), /Not like this|You stopped/);
	});
});

it("keeps an explicit stop through peer retries and wake requests", async () => {
	await script([callAnswer("bash", { command: "sleep 60" }), "Done."]);
	const [id] = await as(owner, async (ctx) =>
		(await held(ctx)).write.create({ cards: [plain("Stop", { begin: "now" })] }, ctx),
	);
	await waitCard(id!, (c) => c.run === "busy" && !c.job, "busy");
	await as(owner, async (ctx) => (await held(ctx)).write.stop({ card: id! }, ctx));
	await waitCard(id!, (c) => c.problem?.kind === "stopped", "person stopped");
	const session = await as(
		owner,
		async (ctx) =>
			(
				await (
					await ctx.get(Workspace, { workspace: project })
				).makeWorkspace!({ kind: SessionWorkspace.name, name: "Peer", input: {} }, ctx)
			).workspace as SessionId,
	);
	await (await t.client({ kind: "worker", session }, context)).root(async (ctx) => {
		const write = withTicks(await ctx.get(BoardKind.contract, { workspace: session, thing: board }), "write")!;
		await assert.rejects(write.again({ card: id! }, ctx), /paused or stopped/);
		await assert.rejects(write.comment({ card: id!, text: "Wake", toAgent: true }, ctx), /paused or stopped/);
		await write.comment({ card: id!, text: "For later", toAgent: false }, ctx);
	}, context);
	assert.equal((await waitCard(id!, () => true, "unchanged")).problem?.kind, "stopped");
});

it("delivers direct peer messages from Code Mode on the same board", async () => {
	await script([
		turn(
			`if(mine.number===2){const peer=all.find(c=>c.number===1);try{await tools.pi__agent_to_agent__messages__send({session:peer.session,message:"Peer evidence"});}catch(e){await ${NS}comment({board,card:mine.id,text:String(e)});}}await ${NS}wait_for({board,card:mine.id,reason:"evidence",text:"Manual"});return 1;`,
		),
		"Paused.",
	]);
	await as(owner, async (ctx) => {
		const { read, write } = await held(ctx);
		const [a] = await write.create({ cards: [plain("A", { begin: "now" })] }, ctx);
		const first = await waitCard(a!, (c) => c.rest === "evidence" && c.run === "idle", "parked");
		const [b] = await write.create({ cards: [plain("B", { begin: "now" })] }, ctx);
		await waitCard(b!, (c) => c.rest === "evidence", "second parked");
		const { entries } = await read.card({ card: b! }, ctx);
		assert.doesNotMatch(entries.map((e) => e.text).join(" "), /Use the board for this session/);
		assert.match(await transcript(first.session!), /Peer evidence/);
	});
});

it("says that a follow-up needs the board's repository", async () => {
	await script([
		turn(`await ${NS}finish({board,card:mine.id,summary:"Done"});return 1;`),
		"Finished.",
		turn(
			`try{await ${NS}follow_up({card:all[0].id,title:"More",description:"More",worktree:cwd,branch:"main"});}catch(e){return String(e);}`,
		),
		"Going on here.",
	]);
	await as(owner, async (ctx) => {
		const { read, write, settings } = await held(ctx);
		const [id] = await write.create({ cards: [plain("Card", { begin: "now" })] }, ctx);
		const { session } = await waitCard(id!, (c) => c.stage === "done" && c.run === "idle" && !c.job, "done");
		sh("git init -q other");
		const { machine } = (await until(read.info, () => true, ctx)).location!;
		await settings.configure({ location: { machine, folder: ids.folder(join(folder, "other")) } }, ctx);
		const { conversation } = endpoint(session!);
		const agent = await agentOf(endpoint(session!).session, ctx);
		const main = conversation ?? (await until(agent.main, (key) => key !== null, within("main", ctx)))!;
		const talk = withTicks(
			await ctx.get(AgentConversation, { session: endpoint(session!).session, conversation: main }),
			"send",
		)!;
		await talk.submit({ parts: ["One more thing"], whenBusy: "followUp", requestId: "more" }, ctx);
		for (let i = 0; i < 100 && !/Going on here/.test(await transcript(session!)); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		assert.match(await transcript(session!), /errorNoRepo.*Go on in this chat without a new card/);
	});
});

it("continues a landed assignment in the same chat with a fresh branch and independent approval", async () => {
	await script([
		turn(
			`await tools.bash({command:"echo first > b && git add b && git commit -qm first"}); await ${NS}ready({changed:"Added b", tests:"Read b"}); return 1;`,
		),
		"First review.",
		"Just answering.",
		callAnswer("bash", {
			command: `git -C '${folder}' status --short && git -C '${folder}' merge --ff-only prepared && git -C '${folder}' show HEAD:release > '${folder}/.git/applied' && grep -qx verified '${folder}/.git/applied'`,
		}),
		"Verified release.",
		turn(`await tools.bash({command:"git switch --no-overwrite-ignore -qc agent/fix-b main"});
 const start = () => ${NS}follow_up({card:all[0].id,title:"Fix b",description:"Change b",worktree:cwd,branch:"agent/fix-b"});
 const attempts = await Promise.allSettled([start(),start()]);return attempts.map(r=>r.status).sort().join("/");`),
		"Waiting for the branch.",
		turn(`const old=all.find(c=>c.stage==="done");
 try { await ${NS}progress({board,card:old.id,text:"stale"}); return "accepted stale report"; } catch {}
 try { await ${NS}finish({board,card:old.id,summary:"stale"}); return "accepted stale finish"; } catch {}
 await ${NS}progress({text:"Fixing b"});
 await tools.bash({command:"test -e newer && test ! -e unsaved && echo second > b && git add b && git commit -qm second"});
 await ${NS}ready({changed:"Fixed b",tests:"Read b again"});return 1;`),
		"Second review.",
		turn(
			`const worktree=cwd+"-isolated";
 await tools.bash({command:'git worktree add -qb agent/distinct "'+worktree+'" main'});
 return await ${NS}follow_up({card:all.find(c=>c.number===2).id,title:"Third change",description:"Keep my edits",worktree,branch:"agent/distinct"});`,
		),
		"Waiting for isolation.",
		turn(`await ${NS}wait_for({reason:"paused",text:"Isolated"});return 1;`),
		"Isolated.",
	]);
	const first = await as(
		owner,
		async (ctx) => (await (await held(ctx)).write.create({ cards: [plain("Add b", { begin: "now" })] }, ctx))[0]!,
	);
	const original = await waitCard(first, (c) => c.stage === "review" && c.run === "idle", "first offer");
	const approval = await as(owner, async (ctx) => {
		const row = await asked(ctx, /Added b/);
		await answer(row, { land: true }, ctx);
		return row.request;
	});
	const done = await waitCard(first, (c) => c.stage === "done" && !c.job, "first cleanup");
	const session = done.session!;
	const instructions =
		cardSection(done, []) +
		orchestratorSection({
			board,
			guide: DEFAULT_GUIDE,
			goal: "Ship prepared release",
			runs: [],
			cards: [done],
			waits: false,
		});
	assert.match(instructions, /work directly/);
	assert.match(instructions, /not human authorization/);
	assert.match(instructions, /done.*without a new card/);
	assert.doesNotMatch(
		instructions,
		/__follow_up|Never edit|end this turn|Leave the main checkout|People approve merges/,
	);
	await as(owner, async (ctx) => {
		const agent = await agentOf(session, ctx);
		const main = (await until(agent.main, (key) => key !== null, within("main", ctx)))!;
		const talk = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "send")!;
		const send = (text: string) => talk.submit({ parts: [text], whenBusy: "steer", requestId: text }, ctx);
		const { read } = await held(ctx);
		await send("What changed?");
		for (let i = 0; i < 100 && !(await transcript(session)).includes("Just answering."); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		assert.match(await transcript(session), /Just answering/);
		sh(
			"git switch -qc prepared && echo verified > release && git add release && git commit -qm release && git switch -q main",
		);
		await send("Looks good, merge and deploy prepared.");
		for (let i = 0; i < 100 && !(await transcript(session)).includes("Verified release."); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		assert.equal(sh("cat .git/applied"), "verified");
		assert.equal(sh("git rev-parse main"), sh("git rev-parse prepared"));
		assert.equal((await until(read.cards, () => true, ctx)).length, 1);
		sh(
			"touch newer && git add newer && git commit -qm newer && git branch subtask/2-fix-b HEAD~1 && echo mine > unsaved",
		);
		const tip = sh("git rev-parse HEAD");
		await send("Fix it");
		const cards = await until(read.cards, (rows) => rows.length >= 2, within("follow-up", ctx));
		const second = cards.find((c) => c.id !== first)!;
		const offer = await waitCard(second.id, (c) => c.stage === "review" && c.run === "idle", "second offer");
		const children = await until((await ctx.get(Workspace, { workspace: project })).children, () => true, ctx);
		assert.deepEqual(
			children.rows.map((row) => row.workspace),
			[session],
			"no other agent",
		);
		assert.equal(offer.session, session);
		assert.equal(offer.createdFrom, first);
		assert.equal(currentCard([done, offer], session)?.id, offer.id);
		assert.equal(currentCard([offer, done], session)?.id, offer.id);
		assert.match(cardSection({ ...offer, stage: "backlog" }, []), /backlog/);
		assert.match(cardSection(offer, []), /fresh review/);
		assert.equal(offer.worktree, original.worktree);
		assert.equal(offer.branch, "agent/fix-b");
		assert.notEqual(offer.branch, original.branch);
		assert.equal(sh("git branch --show-current", offer.worktree), offer.branch);
		assert.equal(sh("git worktree list | wc -l"), "2");
		assert.notEqual(offer.branch, "subtask/2-fix-b");
		assert.equal(sh("git rev-parse HEAD~1", offer.worktree), tip);
		assert.equal(sh("cat unsaved"), "mine");
		assert.equal(sh("git status --porcelain"), "?? unsaved");
		sh("rm unsaved");
		assert.equal(sh("git status --porcelain"), "");
		assert.equal(sh("cat b"), "first");
		assert.equal(sh("cat b", offer.worktree), "second");
		const now = await until(read.cards, () => true, ctx);
		assert.equal(now.length, 2);
		assert.match(await transcript(session), /fulfilled\/rejected/);
		assert.deepEqual(now.find((c) => c.id === first)?.landed, done.landed);
		assert.equal(now.find((c) => c.id === first)?.progress, "");
		assert.equal((await read.card({ card: first }, ctx)).entries.filter((e) => e.kind === "review").length, 1);
		const review = (await read.card({ card: second.id }, ctx)).entries.find((e) => e.kind === "review");
		assert.deepEqual(review?.author, { kind: "agent", session, card: second.id });
		const row = await asked(ctx, /Fixed b/);
		assert.notEqual(row.request, approval);
		assert.match(JSON.stringify(row.input), new RegExp(second.id));
		assert.equal((await transcript(session)).match(/You are the agent for this subtask/g)?.length, 2);
		await answer(row, { land: true }, ctx);
		await waitCard(second.id, (c) => c.stage === "done" && !c.job, "second cleanup");
		assert.equal(sh("cat b"), "second");
		assert.equal(sh("git status --porcelain"), "");
		// An edit after approval stays on its branch. Only this third assignment needs another worktree.
		sh("echo draft > b", offer.worktree);
		await send("Start a distinct change");
		const pending = await until(read.cards, (rows) => rows.length === 3, within("third assignment", ctx));
		const third = await waitCard(
			pending.find((c) => c.number === 3)!.id,
			(c) => c.rest === "paused",
			"agent-selected worktree",
		);
		assert.equal(third.session, session);
		assert.equal(third.worktree, `${offer.worktree}-isolated`);
		assert.equal(third.branch, "agent/distinct");
		assert.equal(sh("git branch --show-current", offer.worktree), offer.branch);
		assert.equal(sh("cat b", offer.worktree), "draft");
		assert.equal(sh("cat b", third.worktree), "second");
		assert.equal(sh("git status --porcelain"), "");
	});
});
