// Tasks on a real temporary Pi with a scripted model: two side by side, each with its own lead; one agent alone; a chat
// that becomes a task; and what an agent can make.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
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
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionControl,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type BoardId, BoardKind, FIRST_CONFIG } from "../../board/contract.ts";
import { endpoint } from "../../board/shared/address.ts";
import { setupCopy } from "../../board/test/script.ts";
import { Cleanup, InWorktree, WithWorktree } from "../../worktree/contract.ts";
import {
	ProjectBoard,
	ProjectLead,
	SessionTasks,
	Task,
	type TaskInput,
	TaskNotes,
	TaskTools,
	ToBacklog,
	Updates,
} from "../contract.ts";
import { chatColumnOf } from "../facts.ts";

const ROOT = await setupCopy();
type Root = Ctx<PiRoamPrincipal>;
let t: TestServer;
let folder: string;
let owner: PagePerson;
let project: WorkspaceId;

beforeEach(async () => {
	folder = await realpath(await mkdtemp(join(tmpdir(), "tasks-")));
	execFileSync(
		"sh",
		[
			"-c",
			"git init -q -b main && git config user.name T && git config user.email t@example.com && echo 1 > a && git add . && git commit -qm first",
		],
		{ cwd: folder },
	);
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const input = { folder: ids.folder(folder), machine };
		const by = { kind: "person", person: owner.person } as const;
		project = (
			await makeWorkspace(things, Project, { workspace: await things.pi({}, ctx), name: "Project", input, by }, ctx)
		).workspace;
	}, context);
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
	await rm(`${folder}.worktrees`, { recursive: true, force: true });
});

const asOwner = async <T>(fn: (ctx: Root) => Promise<T>): Promise<T> =>
	(await t.client(owner, context)).root(fn, context);

/** What the model answers, in order. */
async function script(answers: readonly string[]): Promise<void> {
	await asOwner(async (ctx) => {
		const provider = await testModelProvider(t, { workspace: project, by: owner, script: answers }, ctx);
		const list = await ctx.get(ThingsList, { workspace: project, kind: SessionDefaultsKind.name, from: "here" });
		const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the defaults", ctx))).rows;
		const thing = idOf(SessionDefaultsKind, row!)!;
		const defaults = await ctx.get(SessionDefaultsKind.contract, { workspace: project, thing });
		await withTicks(defaults, "edit")!.setFields(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
	});
}

async function make(name: string, input: TaskInput): Promise<WorkspaceId> {
	return t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const asked = { workspace: project, name, input, by };
		return (await makeWorkspace(await ctx.get(Things, {}), Task, asked, ctx)).workspace;
	}, context);
}

async function newChat(ctx: Root, name = "Chat"): Promise<SessionId> {
	const place = await ctx.get(Workspace, { workspace: project });
	return sessionOf((await place.makeWorkspace!({ kind: SessionWorkspace.name, name, input: {} }, ctx)).workspace);
}

/** A message to a session, as its first one from the composer. */
const say = (session: SessionId, text: string) =>
	t.host.root(async (root) => {
		await (await root.get(SessionControl, { session })).send(
			{ text, author: { kind: "person", person: owner.person, name: "Owner" }, requestId: `say-${text}` },
			root,
		);
	}, context);
const control = (session: SessionId) =>
	t.host.root(async (root) => (await root.get(SessionControl, { session })).answer({ entries: 20 }, root), context);
const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The open request whose line matches, as the Inbox lists it. */
async function waiting(line: RegExp, ctx: Root) {
	const inbox = await ctx.get(RequestInbox, {});
	for (let i = 0; i < 200; i++) {
		const { rows } = await inbox.actionablePage({ limit: 50 }, ctx);
		const row = rows.find((each) => line.test(JSON.stringify(each.input)));
		if (row !== undefined) return row;
		await pause(50);
	}
	throw new Error(`nothing asks ${line}`);
}

async function answer(line: RegExp, text: string, ctx: Root): Promise<void> {
	const row = await waiting(line, ctx);
	await withTicks(await ctx.get(Request, { request: row.request }), "respond")!.answer(
		{ answer: { again: false, text } as never },
		ctx,
	);
}

const startIt = async (task: WorkspaceId, ctx: Root) => (await ctx.get(TaskNotes, { task })).start({}, ctx);
const one = { title: "Writer", body: "Write it." };

async function boardOf(task: WorkspaceId, ctx: Root) {
	const list = await ctx.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
	const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the board", ctx))).rows;
	const ref = await ctx.get(BoardKind.contract, { workspace: task, thing: row!.thing as BoardId });
	return {
		manage: withTicks(ref, "manage")!,
		read: withTicks(ref, "read")!,
		write: withTicks(ref, "write")!,
		settings: withTicks(ref, "settings")!,
	};
}

const childrenOf = async (place: WorkspaceId, ctx: Root) =>
	(await until((await ctx.get(Workspace, { workspace: place })).children, () => true, ctx)).rows;

it("runs two tasks side by side, each with its own lead, goal and settings, the second set up like the first", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const tasks = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		const task = await make("One", { spec: "# One\n\nFirst thing." });
		const first = await boardOf(task, ctx);
		const info = await until(first.read.info, (now) => now.location?.folder === folder, within("its folder", ctx));
		assert.equal(info.config.publish, "pr", "never straight to main");
		assert.equal(info.goal, "# One\n\nFirst thing.");
		await tasks.start({ task: "One", split: true }, ctx);
		const { session } = await until(first.read.orchestrator, (now) => now.session !== null, within("a lead", ctx));
		await first.settings.configure(
			{ config: { ...FIRST_CONFIG, publish: "local", setup: ["true"], paused: true } },
			ctx,
		);
		const two = await make("Two", { spec: "Second thing." });
		const second = await boardOf(two, ctx);
		await tasks.start({ task: "two", split: true }, ctx);
		const other = await until(second.read.orchestrator, (now) => now.session !== null, within("a lead", ctx));
		assert.notEqual(other.session, session);
		const { config } = await until(second.read.info, () => true, ctx);
		assert.deepEqual([config.publish, config.setup, config.paused], ["local", ["true"], false]);
		assert.deepEqual(
			(await childrenOf(task, ctx)).map((row) => row.name),
			["Lead"],
		);
		assert.deepEqual(await tasks.start({ task: "One" }, ctx), {
			session,
			existing: true,
			alone: false,
			waitsFor: [],
		});
	});
});

it("serializes starts before allocating a session, including retries from another chat", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const task = await make("Concurrent", { spec: "One worker" });
		const clients = await Promise.all([1, 2].map(async () => ctx.get(SessionTasks, { session: await newChat(ctx) })));
		const results = await Promise.all(clients.map((c) => c.start({ task }, ctx)));
		const retry = await clients[1]!.start({ task, split: true }, ctx);
		assert.equal(retry.existing, true);
		assert.ok(retry.session);
		assert.equal(results.filter((r) => !r.existing).length, 1);
		assert.ok(results.every((r) => r.session === retry.session && !r.alone));
		assert.deepEqual(
			(await childrenOf(task, ctx)).map((c) => c.workspace),
			[retry.session],
		);
	});
});

it("gives a small task to one agent, without a lead", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const task = await make("Fix it", { spec: "The test is flaky." });
		await (await ctx.get(SessionTasks, { session: await newChat(ctx) })).start({ task }, ctx);
		const { read } = await boardOf(task, ctx);
		const [card] = await until(read.cards, (now) => !!now[0]?.session, within("its agent", ctx));
		assert.equal(card!.title, "Fix it");
		assert.equal((await until(read.orchestrator, () => true, ctx)).session, null);
	});
});

it("answers a question in a shaped task without starting a worker or changing checkouts", async () => {
	await script(["It exports notes."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		await tasks.save({ name: "Export", spec: "Export notes." }, ctx);
		const before = git("worktree", "list", "--porcelain");
		await say(chat, "What does this do?");
		for (let i = 0; i < 100 && !(await control(chat)).answers.length; i++) await pause(50);
		assert.equal((await control(chat)).answers[0]?.text, "It exports notes.");
		assert.equal((await tasks.list({}, ctx)).tasks[0]?.started, false);
		assert.equal(git("worktree", "list", "--porcelain"), before);
	});
});

it("works directly in a tracked chat without starting a board assignment", async () => {
	await script([callAnswer("bash", { command: "echo requested > result" }), "Done."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task } = await tasks.save({ name: "Direct", spec: "Write result." }, ctx);
		const before = git("worktree", "list", "--porcelain");
		await say(chat, "Write the result here yourself.");
		for (let i = 0; i < 100 && !existsSync(join(folder, "result")); i++) await pause(50);
		assert.equal(await readFile(join(folder, "result"), "utf8"), "requested\n");
		assert.equal(git("worktree", "list", "--porcelain"), before);
		const { read } = await boardOf(task, ctx);
		assert.deepEqual(await until(read.cards, () => true, ctx), []);
	});
});

it("makes a chat its own task, once, and starts nothing until it is told to", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task } = await tasks.save({ name: "Export", spec: "Export notes." }, ctx);
		assert.equal((await tasks.save({ spec: "Export all notes." }, ctx)).task, task, "the same task again");
		const { read } = await boardOf(task, ctx);
		assert.equal((await until(read.info, () => true, ctx)).goal, "Export all notes.");
		assert.deepEqual(
			(await childrenOf(task, ctx)).map((row) => row.workspace),
			[chat],
		);
		const { numbers } = await tasks.add({ subtasks: [one, { title: "Command", body: "Call it.", after: [1] }] }, ctx);
		assert.deepEqual(numbers, [1, 2]);
		await pause(1_500);
		let cards = await until(read.cards, (now) => now.length === 2, within("subtasks", ctx));
		assert.ok(
			cards.every((card) => card.session === null && card.stage === "backlog"),
			"nobody works on it",
		);
		const [listed] = (await tasks.list({}, ctx)).tasks;
		assert.deepEqual([listed!.started, listed!.column], [false, "shaped"], "a spec makes it shaped");
		assert.ok(cards.every((card) => card.status === "shaped"));

		await tasks.comment({ subtask: 2, text: "Keep the old flag." }, ctx);
		// A checklist does not opt into delegation.
		assert.equal((await startIt(task, ctx)).session, chat);
		assert.equal((await until(read.orchestrator, () => true, ctx)).session, null);
		cards = await until(read.cards, (rows) => rows.some((c) => c.session === chat), within("one worker", ctx));
		assert.equal(cards.filter((c) => c.session !== null).length, 1);
		assert.equal(cards.filter((c) => c.stage === "backlog" && !c.autoStart).length, 2);
		const assignment = await read.card({ card: cards.find((c) => c.session === chat)!.id }, ctx);
		assert.match(assignment.description, /#2 Command after #1\nCall it\.\nComment: Keep the old flag\./);
		assert.match(assignment.description, /#1 Writer\nWrite it\./);
		assert.equal(
			(await tasks.list({}, ctx)).tasks[0]!.subtasks.some((c) => c.ready),
			false,
		);
		assert.equal((await tasks.list({}, ctx)).tasks[0]!.started, true);
		assert.deepEqual(await tasks.start({}, ctx), { session: chat, existing: true, alone: false, waitsFor: [] });
		await assert.rejects(tasks.close({}, ctx), /approves/);
	});
});

it("keeps long checklist details accessible without copying them into the assignment", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const body = "z".repeat(1500);
		const { task } = await tasks.add({ name: "Long", subtasks: [{ title: "Verify", body }] }, ctx);
		await startIt(task, ctx);
		const { read } = await boardOf(task, ctx);
		const cards = await until(read.cards, (rows) => rows.some((c) => c.session === chat), within("assigned", ctx));
		const assignment = await read.card({ card: cards.find((c) => c.session === chat)!.id }, ctx);
		assert.match(assignment.description, /#1 Verify \(read details\)/);
		assert.ok(!assignment.description.includes(body));
		assert.equal((await tasks.read({ subtask: 1 }, ctx)).body, body);
		const other = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		await assert.rejects(other.claim({ task, subtask: 1 }, ctx), /already has a worker/);
	});
});

it("finishes a chat's research without offering its unpublished starting commit as a PR", async () => {
	// PR mode, but redirect all Git traffic to a disposable bare repository.
	const remote = join(folder, ".git", "origin.git");
	git("init", "--bare", "-q", "-b", "main", remote);
	git("config", `url.${remote}.insteadOf`, "https://github.com/acme/demo.git");
	git("remote", "add", "origin", "https://github.com/acme/demo.git");
	git("push", "-q", "origin", "main");
	const refs = git("ls-remote", "origin");
	await writeFile(join(folder, "a"), "unpublished work\n");
	git("commit", "-qam", "unpublished");
	const inherited = git("rev-parse", "HEAD");
	await script([
		callAnswer("codemode", { code: `return await tools.kavii__board__board__finish({summary:"Findings"})` }),
		"Done.",
	]);
	await asOwner(async (ctx) => {
		const tasks = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		const { task } = await tasks.save({ name: "Research" }, ctx);
		await tasks.start({}, ctx);
		const { read } = await boardOf(task, ctx);
		const [done] = await until(
			read.cards,
			(rows) => rows[0]?.stage === "done" && !rows[0].job,
			within("finish", ctx),
		);
		assert.equal(done!.review?.tip, inherited.trim());
		assert.equal(done!.pr, "");
		assert.equal(done!.landed, null);
		assert.equal(git("ls-remote", "origin"), refs);
		assert.equal(git("rev-parse", "main"), inherited);
		// A completed managed assignment must not claim future tickets by implication.
		await tasks.add({ task, subtasks: [one] }, ctx);
		const next = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		await next.claim({ task, subtask: 2 }, ctx);
		await next.close({ task, subtask: 2, comment: "Independent" }, ctx);
		assert.equal(
			(await until(read.cards, (rows) => rows.length === 2, ctx)).find((c) => c.id === done!.id)?.review?.tip,
			inherited.trim(),
		);
	});
});

it("lets a chat do its task alone, in a worktree with what it had not committed", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		await writeFile(join(folder, "draft"), "half\n");
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task } = await tasks.save({ name: "Small", spec: "A small thing." }, ctx);
		await tasks.start({}, ctx);
		const { read } = await boardOf(task, ctx);
		const [asks] = await until(read.cards, (now) => now[0]?.asking === true, within("the question", ctx));
		assert.equal(asks!.session, chat);
		assert.equal((await tasks.save({ labels: ["active"] }, ctx)).next, "");
		await answer(/Take that along/, "Take it along", ctx);
		const [card] = await until(read.cards, (now) => !!now[0]?.worktree, within("its worktree", ctx));
		for (let i = 0; i < 100 && !existsSync(join(card!.worktree, "draft")); i++) await pause(50);
		assert.ok(existsSync(join(card!.worktree, "draft")), "what it had not committed came along");
		assert.equal((await until(read.orchestrator, () => true, ctx)).session, null, "no lead");
		assert.equal((await childrenOf(task, ctx)).length, 1, "the same chat");
	});
});

it("keeps the shaping chat as lead for three parallel research workers", async () => {
	await script(Array(12).fill("Research complete."));
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task, next } = await tasks.save({ name: "GenUI", spec: "Compare three options." }, ctx);
		assert.match(next, /this chat leads/i);
		const subtasks = ["A2UI", "Vercel", "Oddship"].map((title) => ({ title, body: "Evaluate it." }));
		assert.match((await tasks.add({ subtasks }, ctx)).next, /this chat leads/i);
		assert.equal((await tasks.start({ split: true }, ctx)).session, chat);
		const { read } = await boardOf(task, ctx);
		assert.equal((await until(read.orchestrator, () => true, ctx)).session, chat);
		const cards = await until(read.cards, (rows) => rows.length === 3, ctx);
		const list = await ctx.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
		const thing = (await until(list.list, (l) => !!l.rows.length, ctx)).rows[0]!.thing as BoardId;
		await (await t.client({ kind: "worker", session: chat }, context)).root(async (root) => {
			const ref = await root.get(BoardKind.contract, { workspace: chat, thing });
			await withTicks(ref, "work")!.startRun(
				{ title: "Research", goal: "Compare", cards: cards.map((c) => c.id) },
				root,
			);
		}, context);
		const workers = await until(
			read.cards,
			(rows) => rows.length === 3 && rows.every((c) => c.session && c.job === null),
			within("three workers", ctx),
		);
		assert.equal(new Set([chat, ...workers.map((c) => c.session)]).size, 4);
		assert.equal((await childrenOf(task, ctx)).filter((c) => c.kind === SessionWorkspace.name).length, 1);
		for (const card of workers) {
			const session = chat;
			await (await t.client({ kind: "worker", session }, context)).root(async (root) => {
				const ref = await root.get(BoardKind.contract, { workspace: session, thing });
				const work = withTicks(ref, "work")!;
				await assert.rejects(
					work.progress({ card: card.id, text: "Lead cannot report as worker" }, root),
					/own agent/,
				);
				const sibling = workers.find((w) => w.id !== card.id)!;
				await assert.rejects(
					work.progress(
						{
							card: card.id,
							conversation: endpoint(sibling.session!).conversation,
							text: "Sibling cannot report",
						},
						root,
					),
					/own agent/,
				);
				await work.finish(
					{
						card: card.id,
						conversation: endpoint(card.session!).conversation,
						summary: `Finding for ${card.title}`,
					},
					root,
				);
			}, context);
		}
		await until(read.runs, (runs) => runs[0]?.state === "done", within("all results", ctx));
		const received = (text: string) => workers.every((card) => text.includes(`Finding for ${card.title}`));
		for (let i = 0; i < 100 && !received(await transcript(chat)); i++) await pause(100);
		assert.ok(received(await transcript(chat)), "all three findings returned to the original chat");
	});
});

it("starts a separately filed task with its own lead and never replaces it on a message", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task } = await tasks.save({ name: "Independent", separate: true }, ctx);
		assert.equal((await childrenOf(task, ctx)).length, 0);
		const { session } = await tasks.start({ task, split: true }, ctx);
		assert.ok(session && session !== chat);
		const { read, write } = await boardOf(task, ctx);
		const place = withTicks(await ctx.get(Workspace, { workspace: task }), "move")!;
		await place.archiveWorkspace({ workspace: session, archived: true }, ctx);
		await assert.rejects(write.tell({ id: "follow", text: "Follow up" }, ctx), /archived/i);
		assert.equal((await until(read.orchestrator, () => true, ctx)).session, session);
	});
});

it("does not replace an archived shaping chat when delegating", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const { task } = await (await ctx.get(SessionTasks, { session: chat })).save({ name: "Paused" }, ctx);
		const manager = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		const place = withTicks(await ctx.get(Workspace, { workspace: task }), "move")!;
		await place.archiveWorkspace({ workspace: chat, archived: true }, ctx);
		await assert.rejects(manager.start({ task, split: true }, ctx), /archived/i);
		assert.equal((await manager.list({}, ctx)).tasks[0]!.started, false);
		await place.archiveWorkspace({ workspace: chat, archived: false }, ctx);
		assert.equal((await manager.start({ task, split: true }, ctx)).session, chat);
	});
});

it("asks before subtasks start without the chat's unsaved work, and goes on by itself once it is saved", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		await writeFile(join(folder, "draft"), "half\n");
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task } = await tasks.add({ name: "Split", subtasks: [one] }, ctx);
		const { read, write } = await boardOf(task, ctx);
		await tasks.start({ split: true }, ctx);
		const [card] = await until(read.cards, (now) => now.length === 1, within("it", ctx));
		await write.start({ card: card!.id }, ctx);
		await waiting(/uncommitted file/, ctx);
		assert.equal((await until(read.cards, () => true, ctx))[0]!.worktree, "");
		git("add", ".");
		git("commit", "-qm", "saved");
		await until(read.cards, (now) => !!now[0]?.worktree, within("its start", ctx));
	});
});

it("is an issue tracker: labels, comments, what is ready, claims and closing", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const tasks = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		const { task } = await tasks.save({ name: "Map", spec: "Find the way.", labels: ["map"], separate: true }, ctx);
		await tasks.add(
			{ task: "Map", subtasks: [one, { ...one, title: "Next", after: [1], labels: ["grilling"] }] },
			ctx,
		);
		const ready = async () =>
			(await tasks.list({}, ctx)).tasks[0]!.subtasks.filter((each) => each.ready).map((each) => each.number);
		assert.deepEqual(await ready(), [1]);
		await tasks.claim({ task, subtask: 1 }, ctx);
		assert.deepEqual(await ready(), []);
		await assert.rejects(tasks.claim({ task, subtask: 1 }, ctx), /claimed/);
		await tasks.close({ task, subtask: 1, comment: "SQLite." }, ctx);
		assert.deepEqual(await ready(), [2]);
		assert.equal((await tasks.read({ task, subtask: 1 }, ctx)).comments[0]!.text, "SQLite.");
		await tasks.edit({ task, labels: ["map", "ready-for-agent"] }, ctx);
		await tasks.comment({ task, text: "Go." }, ctx);
		const page = await tasks.read({ task }, ctx);
		assert.deepEqual([page.labels, page.comments.map((each) => each.text)], [["map", "ready-for-agent"], ["Go."]]);
		assert.equal((await tasks.list({ label: "grilling" }, ctx)).tasks[0]!.subtasks.length, 1);
		await tasks.close({ task }, ctx);
		assert.equal((await tasks.list({}, ctx)).tasks.length, 0);
		await pause(1_000);
		const { read } = await boardOf(task, ctx);
		assert.ok((await until(read.cards, () => true, ctx)).every((card) => card.session === null));
	});
});

it("lets a plain chat's agent write a task down", async () => {
	await script([
		callAnswer("codemode", {
			code: `return await tools.kavii__tasks__tools__add({ name: "Export", subtasks: [{ title: "Writer", body: "Write." }] });`,
		}),
		"Made.",
	]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		await say(chat, "Write it down");
		await until(
			(await ctx.get(Workspace, { workspace: project })).children,
			(now) => now.rows.some((each) => each.name === "Export"),
			within("the task", ctx),
		);
	});
});

it("gives a session made while Worktree is chosen a worktree of its own, and the next one none", async () => {
	await script([callAnswer("bash", { command: "pwd > where" }), "Done."]);
	await asOwner(async (ctx) => {
		const options = await ctx.get(InWorktree, { place: project });
		await options.choose({ on: true }, ctx);
		const chat = await newChat(ctx);
		await options.choose({ on: false }, ctx);
		await say(chat, "Try a thing");
		const made = () =>
			git("worktree", "list")
				.split("\n")
				.filter((line) => line.includes("chat/try-a-thing"));
		for (let i = 0; i < 200 && made().length === 0; i++) await pause(50);
		const [at] = made()[0]!.split(" ");
		for (let i = 0; i < 100 && !existsSync(join(at!, "where")); i++) await pause(50);
		assert.equal((await readFile(join(at!, "where"), "utf8")).trim(), at);
		assert.ok(!existsSync(join(folder, "where")));
	});
});

it("uses origin HEAD, the selected full ref and the configured model's branch name", async () => {
	await script(["fix-search-ranking", "Ready."]);
	await asOwner(async (ctx) => {
		const options = await ctx.get(InWorktree, { place: project });
		assert.deepEqual(await options.branches({}, ctx), ["refs/heads/main"]);
		const base = git("rev-parse", "HEAD").trim();
		git("update-ref", "refs/remotes/origin/trunk", base);
		git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
		git("commit", "--allow-empty", "-m", "second");
		git("update-ref", "refs/remotes/origin/main", "HEAD");
		git("branch", "topic");
		const refs = await options.branches({}, ctx);
		assert.deepEqual(refs, [
			"refs/remotes/origin/trunk",
			"refs/heads/main",
			"refs/heads/topic",
			"refs/remotes/origin/main",
		]);
		await options.choose({ on: true, from: refs[0]! }, ctx);
		const chat = await newChat(ctx);
		await options.choose({ on: false }, ctx);
		await say(chat, "Can you help me improve search results?");
		for (let i = 0; i < 150 && !git("worktree", "list").includes("chat/"); i++) await pause(50);
		const made = `chat/fix-search-ranking-${chat.slice(-12)}`;
		assert.ok(git("worktree", "list").includes(made), git("worktree", "list"));
		assert.equal(git("rev-parse", made).trim(), base);
		const other = await newChat(ctx);
		const begin = (session: SessionId) =>
			t.host.root(
				async (root) =>
					(await root.get(WithWorktree, { session })).begin({ person: owner.person, text: "Go" }, root),
				context,
			);
		assert.deepEqual(await begin(other), { kind: "go" });
		await options.choose({ on: true, from: "refs/heads/topic" }, ctx);
		const chosen = await newChat(ctx);
		assert.equal((await begin(chosen)).kind, "note");
		assert.equal(git("rev-parse", `chat/go-${chosen.slice(-12)}`), git("rev-parse", "topic"));
		await options.choose({ on: true, from: "HEAD~1" }, ctx);
		const invalid = await begin(await newChat(ctx));
		assert.ok(invalid.kind === "note" && invalid.note.includes("no longer available"));
	});
});

it("tells a chat whose worktree couldn't be made why, in the words of the setup script", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		await writeFile(join(folder, ".git/hooks/post-checkout"), "#!/bin/sh\necho no pnpm here >&2\nexit 3\n", {
			mode: 0o755,
		});
		git("config", "core.hooksPath", join(folder, ".git/hooks"));
		const begin = await ctx.get(InWorktree, { place: project });
		await begin.choose({ on: true }, ctx);
		const chat = await newChat(ctx);
		const { note } = (await t.host.root(
			async (root) =>
				(await root.get(WithWorktree, { session: chat })).begin({ person: owner.person, text: "Go" }, root),
			context,
		)) as { note: string };
		assert.match(note, /no pnpm here/);
		assert.equal(git("worktree", "list").trim().split("\n").length, 1, "nothing half made is left");
	});
});

it("keeps a session made while Save to Backlog is chosen as a task, without asking a model", async () => {
	await script(["I answered.", "I answered.", "I answered."]);
	await asOwner(async (ctx) => {
		const options = await ctx.get(ToBacklog, { place: project });
		await options.choose({ on: true }, ctx);
		const chat = await newChat(ctx);
		await options.choose({ on: false }, ctx);
		const plain = await newChat(ctx, "Plain");
		await say(chat, "Tidy the notes\n\nAll of them.");
		const { rows } = await until(
			(await ctx.get(Workspace, { workspace: project })).children,
			(now) => now.rows.some((each) => each.name === "Tidy the notes"),
			within("the task", ctx),
		);
		const task = rows.find((each) => each.name === "Tidy the notes")!.workspace;
		const { read } = await boardOf(task, ctx);
		assert.equal((await until(read.info, () => true, ctx)).goal, "Tidy the notes\n\nAll of them.");
		for (let i = 0; i < 100 && (await control(chat)).state !== "idle"; i++) await pause(50);
		assert.deepEqual((await control(chat)).answers, []);
		await say(plain, "Hello");
		for (let i = 0; i < 100 && (await control(plain)).answers.length === 0; i++) await pause(50);
		assert.equal((await control(plain)).answers[0]!.text, "I answered.");
		// Started later, it is that same chat, which already holds the text.
		assert.equal((await startIt(task, ctx)).session, chat);
		for (let i = 0; i < 100 && (await control(chat)).answers.length === 0; i++) await pause(50);
		assert.equal((await control(chat)).answers.length, 1, JSON.stringify(await control(chat)));
	});
});

it("goes from an idea to shaped and back by hand, and starts nothing by that", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const tasks = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		const { task, next } = await tasks.save({ name: "Idea", separate: true }, ctx);
		assert.match(next, /without a chat/);
		const at = async () => (await tasks.list({}, ctx)).tasks[0]!.column;
		assert.equal(await at(), "backlog");
		const notes = await ctx.get(TaskNotes, { task });
		await notes.set({ shaped: true }, ctx);
		assert.equal(await at(), "shaped");
		await notes.set({ shaped: false }, ctx);
		assert.equal(await at(), "backlog");
		await tasks.edit({ task, body: "Now it is clear." }, ctx);
		assert.equal(await at(), "shaped");
		await tasks.add({ task, subtasks: [{ ...one, shaped: false }] }, ctx);
		await tasks.edit({ task, subtask: 1, shaped: true }, ctx);
		const { read } = await boardOf(task, ctx);
		const [card] = await until(read.cards, () => true, ctx);
		assert.deepEqual([card!.status, card!.autoStart, card!.session], ["shaped", false, null]);
		assert.deepEqual(
			(await childrenOf(task, ctx)).map((row) => row.name),
			[],
		);
	});
});

it("has a task wait for another: it starts by itself only if it was told to", async () => {
	await script(["Fine."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const first = (await tasks.save({ name: "First", spec: "1", separate: true }, ctx)).task;
		const told = (await tasks.save({ name: "Told", spec: "2", waitsFor: ["First"] }, ctx)).task;
		const quiet = (await tasks.save({ name: "Quiet", spec: "3", waitsFor: ["first"], separate: true }, ctx)).task;
		await assert.rejects(tasks.edit({ task: first, waitsFor: ["Told"] }, ctx), /circle|each other/);
		assert.deepEqual((await tasks.start({ task: told }, ctx)).waitsFor, ["First"]);
		// While blocked another call records the start request again, unlike a running task.
		assert.deepEqual((await tasks.start({}, ctx)).waitsFor, ["First"]);
		assert.match((await tasks.brief({}, ctx)).text, /Start already queued/);
		assert.match((await tasks.save({ labels: ["queued"] }, ctx)).next, /already queued/);
		const seen = async (task: WorkspaceId) => (await tasks.list({}, ctx)).tasks.find((each) => each.task === task)!;
		await pause(4_000);
		assert.deepEqual([(await seen(told)).started, (await seen(told)).startsItself], [false, true]);
		assert.deepEqual((await seen(quiet)).waitsFor, ["First"]);
		await tasks.close({ task: first }, ctx);
		for (let i = 0; i < 100 && !(await seen(told)).started; i++) await pause(100);
		assert.equal((await seen(told)).started, true);
		assert.equal((await tasks.start({ task: told }, ctx)).session, chat);
		assert.deepEqual([(await seen(quiet)).started, (await seen(quiet)).waitsFor], [false, []]);
	});
});

it("gives a project one lead, told of the board as it is, which writes tasks down beside itself", async () => {
	await script([
		callAnswer("codemode", {
			code: `return await tools.kavii__tasks__tools__save({ name: "Sync", spec: "Sync notes." });`,
		}),
		"Written down.",
	]);
	await asOwner(async (ctx) => {
		const lead = await ctx.get(ProjectLead, { project });
		assert.equal(await until(lead.chat, () => true, ctx), null);
		const { session } = await lead.open({}, ctx);
		await until(lead.chat, (now) => now === session, within("the board to know its lead", ctx));
		assert.equal((await lead.open({}, ctx)).session, session, "the same chat again");
		await say(session, "Write sync down");
		const { rows } = await until(
			(await ctx.get(Workspace, { workspace: project })).children,
			(now) => now.rows.some((each) => each.name === "Sync"),
			within("the task", ctx),
		);
		assert.ok(
			rows.some((each) => each.workspace === session),
			"it stays the project's",
		);
		const tasks = await ctx.get(SessionTasks, { session });
		const { text } = await tasks.brief({}, ctx);
		assert.match(text, /"name":"Sync"/);
		assert.match(text, /"column":"shaped","started":false/);
		const { task, next } = await tasks.save({ name: "History", spec: "Keep evidence" }, ctx);
		assert.match(next, /parent board without a chat/);
		await tasks.close({ task, comment: "Verified" }, ctx);
		assert.doesNotMatch((await tasks.brief({}, ctx)).text, /History/);
		assert.ok((await tasks.list({ closed: true }, ctx)).tasks.some((row) => row.task === task));
		assert.equal((await tasks.read({ task }, ctx)).comments[0]?.text, "Verified");
		assert.equal((await (await ctx.get(SessionTasks, { session: await newChat(ctx) })).brief({}, ctx)).text, "");
	});
});

it("gives Global and every project a board by itself, one each, and a removed one comes back", async () => {
	await asOwner(async (ctx) => {
		const pi = (await until((await ctx.get(Workspace, { workspace: project })).info, () => true, ctx)).parent!;
		const boards = async (place: WorkspaceId) =>
			(await ctx.get(ThingsList, { workspace: place, kind: ProjectBoard.name, from: "here" })).list;
		const [first] = (await until(await boards(project), (now) => now.rows.length > 0, within("its board", ctx))).rows;
		const [own] = (await until(await boards(pi), (now) => now.rows.length > 0, within("Global's", ctx))).rows;
		assert.equal(own!.fixed, true);
		const lead = await ctx.get(ProjectLead, { project });
		const asked = await Promise.all([lead.board({}, ctx), lead.board({}, ctx)]);
		assert.deepEqual(
			asked.map((each) => each.board),
			[first!.thing, first!.thing],
		);
		await t.host.root(async (root) => (await root.get(Things, {})).remove({ thing: first!.thing }, root), context);
		const { rows } = await until(
			await boards(project),
			(now) => now.rows.some((each) => each.thing !== first!.thing),
			within("a new one", ctx),
		);
		assert.equal(rows.length, 1);
	});
});

it("makes a task of a chat in Global, for its own board", async () => {
	await asOwner(async (ctx) => {
		const pi = (await until((await ctx.get(Workspace, { workspace: project })).info, () => true, ctx)).parent!;
		const place = await ctx.get(Workspace, { workspace: pi });
		const made = await place.makeWorkspace!({ kind: SessionWorkspace.name, name: "Errand", input: {} }, ctx);
		const { task } = await (await ctx.get(SessionTasks, { session: sessionOf(made.workspace) })).save(
			{ name: "Errand", spec: "Look it up." },
			ctx,
		);
		const { rows } = await until(
			place.children,
			(now) => now.rows.some((each) => each.workspace === task),
			within("the task", ctx),
		);
		assert.equal(rows.find((each) => each.workspace === task)!.kind, Task.name);
		const here = await ctx.get(SessionTasks, { session: await newChat(ctx) });
		assert.deepEqual((await here.list({}, ctx)).tasks, [], "none of the project's");
	});
});

it("has a started task's agent work in a worktree from its first step, never in the project's folder", async () => {
	await script([callAnswer("bash", { command: "pwd > where; git add .; git commit -qm mine" }), "Done.", "Done."]);
	await asOwner(async (ctx) => {
		const task = await make("Try", { spec: "Try it." });
		const { session } = await startIt(task, ctx);
		const { read } = await boardOf(task, ctx);
		const [card] = await until(read.cards, (now) => !!now[0]?.worktree, within("its worktree", ctx));
		assert.equal(card!.session, session);
		for (let i = 0; i < 200 && !existsSync(join(card!.worktree, "where")); i++) await pause(50);
		assert.equal((await readFile(join(card!.worktree, "where"), "utf8")).trim(), card!.worktree);
		assert.ok(!existsSync(join(folder, "where")));
		assert.equal(git("rev-list", "--count", "main").trim(), "1");
	});
});

it("starts from words in the chat as from the button: in worktrees, alone or leading, with main untouched", async () => {
	const write = callAnswer("bash", { command: "pwd > where; git add .; git commit -qm mine" });
	const start = callAnswer("codemode", { code: "return await tools.kavii__tasks__tools__start({});" });
	// The start returns in the original environment; the assignment follows in its own checkout.
	await script([start, callAnswer("bash", { command: "pwd" }), "Preparing.", write, "Done."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const { task } = await (await ctx.get(SessionTasks, { session: chat })).save(
			{ name: "Try", spec: "Try it." },
			ctx,
		);
		await say(chat, "go");
		const { read } = await boardOf(task, ctx);
		const [card] = await until(read.cards, (now) => !!now[0]?.worktree, within("its worktree", ctx));
		assert.equal(card!.session, chat);
		for (let i = 0; i < 200 && !existsSync(join(card!.worktree, "where")); i++) await pause(50);
		assert.ok(existsSync(join(card!.worktree, "where")));
		assert.match(await transcript(chat), /Preparing\./);
		assert.ok(!existsSync(join(folder, "where")));
		assert.equal(git("rev-list", "--count", "main").trim(), "1");
	});
	await script([
		callAnswer("codemode", { code: "return await tools.kavii__tasks__tools__start({split:true});" }),
		"Started.",
	]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const { task } = await (await ctx.get(SessionTasks, { session: chat })).add(
			{ name: "Split", subtasks: [one] },
			ctx,
		);
		await say(chat, "go");
		const { read } = await boardOf(task, ctx);
		await until(read.desks, (now) => now.some((desk) => desk.begun === true), within("its start", ctx));
		assert.equal((await until(read.orchestrator, () => true, ctx)).session, chat, "it leads");
		assert.equal(git("rev-list", "--count", "main").trim(), "1");
	});
});

it("calls a chat that leads subtasks Lead, but keeps the name a person gave it and that of one working alone", async () => {
	await script(["Fine.", "Fine.", "Fine."]);
	await asOwner(async (ctx) => {
		const nameOf = async (session: SessionId) =>
			(await until((await ctx.get(Workspace, { workspace: session })).info, () => true, ctx)).name;
		const chat = async (text: string) => {
			const place = await ctx.get(Workspace, { workspace: project });
			const input = { nameFromFirstMessage: true };
			const made = await place.makeWorkspace!({ kind: SessionWorkspace.name, name: "New", input }, ctx);
			const session = sessionOf(made.workspace);
			await say(session, text);
			for (let i = 0; i < 100 && (await nameOf(session)) === "New"; i++) await pause(50);
			return { session, tasks: await ctx.get(SessionTasks, { session }) };
		};
		const leads = await chat("Grill me about exports");
		const named = await chat("Grill me about imports");
		const alone = await chat("Fix a typo");
		assert.equal(await nameOf(leads.session), "Grill me about exports");
		await withTicks(await ctx.get(Workspace, { workspace: named.session }), "rename")!.setName({ name: "Mine" }, ctx);
		await leads.tasks.add({ name: "Exports", subtasks: [one] }, ctx);
		await named.tasks.add({ name: "Imports", subtasks: [one] }, ctx);
		await leads.tasks.start({ split: true }, ctx);
		await named.tasks.start({ split: true }, ctx);
		await alone.tasks.save({ name: "Typo", spec: "Fix it." }, ctx);
		for (let i = 0; i < 200 && (await nameOf(leads.session)) !== "Lead"; i++) await pause(50);
		await pause(1_500);
		assert.deepEqual(await Promise.all([leads, named, alone].map((each) => nameOf(each.session))), [
			"Lead",
			"Mine",
			"Fix a typo",
		]);
	});
});

it("stops a task's agents when it is archived", async () => {
	await script([callAnswer("bash", { command: "touch began; sleep 4; touch went-on" }), "Done."]);
	await asOwner(async (ctx) => {
		const task = await make("Long", { spec: "Take your time." });
		await (await ctx.get(SessionTasks, { session: await newChat(ctx) })).start({ task }, ctx);
		const { read } = await boardOf(task, ctx);
		const [card] = await until(
			read.cards,
			(now) => now[0]?.run === "busy" && now[0].worktree !== "",
			within("its agent", ctx),
		);
		for (let i = 0; i < 100 && !existsSync(join(card!.worktree, "began")); i++)
			await new Promise((resolve) => setTimeout(resolve, 50));
		assert.ok(existsSync(join(card!.worktree, "began")));
		const place = withTicks(await ctx.get(Workspace, { workspace: project }), "move")!;
		await place.archiveWorkspace({ workspace: task, archived: true }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 6_000));
		assert.ok(!existsSync(join(card!.worktree, "went-on")), "it went on after the archive");
	});
});

it("puts a chat that is no task where its mark says, and never calls a quiet one done", () => {
	const at = (["working", "failed", "unread", "idle"] as const).map((mark) => chatColumnOf(mark, 0));
	assert.deepEqual(at, ["running", "needs", "idle", "idle"]);
	assert.equal(chatColumnOf("working", 1), "needs", "it waits for an answer");
});

async function transcript(session: SessionId): Promise<string> {
	return asOwner(async (ctx) => {
		const agent = await agentOf(session, ctx);
		const main = (await until(agent.main, (key) => key !== null, within("main", ctx)))!;
		const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read")!;
		return JSON.stringify(await feed.entries({ limit: 100, order: "ascending" }, ctx));
	});
}

async function agentOf(session: SessionId, ctx: Root) {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list.list, (now) => now.rows.length > 0, within("the agent", ctx))).rows;
	return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
}

it("delivers every edit once to an idle subscriber across restart and stops after unsubscribe", async () => {
	await script(Array(10).fill("Noted."));
	const { task, chat, writer } = await asOwner(async (ctx) => {
		const writer = await newChat(ctx);
		const source = await ctx.get(SessionTasks, { session: writer });
		const { task } = await source.save({ name: "Mailbox", separate: true }, ctx);
		await source.add({ task, subtasks: [one, { title: "Other", body: "Separate" }] }, ctx);
		const chat = await newChat(ctx, "Reader");
		const reader = await ctx.get(SessionTasks, { session: chat });
		const snapshot = await reader.subscribe({ task, subtask: 1 }, ctx);
		assert.match(snapshot.text, /Writer/);
		assert.doesNotMatch(snapshot.text, /Other/);
		assert.equal((await source.list({}, ctx)).tasks[0]!.subtasks[0]!.claimed, false);
		await source.comment({ task, subtask: 2, text: "Invisible" }, ctx);
		await source.comment({ task, subtask: 1, text: "First observation" }, ctx);
		await source.comment({ task, subtask: 1, text: "Second observation" }, ctx);
		await source.edit({ task, subtask: 1, body: "Intermediate draft" }, ctx);
		await source.edit({ task, subtask: 1, body: one.body }, ctx);
		await source.edit({ task, subtask: 1, blockedBy: [2] }, ctx);
		await source.edit({ task, subtask: 1, blockedBy: [2] }, ctx);
		await source.edit({ task, subtask: 1, blockedBy: [] }, ctx);
		return { task, chat, writer };
	});
	t = await t.restart(context);
	for (let n = 0; n < 100 && !(await control(chat)).answers.length; n++) await pause(100);
	const said = await transcript(chat);
	assert.match(said, /First observation.*Second observation.*Intermediate draft.*Write it\./s);
	assert.doesNotMatch(said, /Invisible/);
	assert.equal(said.match(/blockedBy/g)?.length, 2, "dependency added and removed, not the no-op");
	await asOwner(async (ctx) => {
		const reader = await ctx.get(SessionTasks, { session: chat });
		const source = await ctx.get(SessionTasks, { session: writer });
		await reader.subscribe({ task, subtask: 1, enabled: false }, ctx);
		await source.comment({ task, subtask: 1, text: "After unsubscribe" }, ctx);
	});
	await pause(2200);
	const after = await transcript(chat);
	assert.doesNotMatch(after, /After unsubscribe/);
	assert.equal(after.match(/First observation/g)?.length, 1);
	assert.equal((await control(chat)).answers.length, 1);
});

it("tracks two assigned tickets in one worker session and reports the first before the second finishes", async () => {
	await script(["Fine.", "First result.", "Second result."]);
	await asOwner(async (ctx) => {
		const lead = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: lead });
		const { task } = await tasks.add(
			{
				name: "Parallel",
				subtasks: [
					{ title: "Worktree", body: "Own the change." },
					one,
					{ title: "Second", body: "Next.", after: [2] },
				],
			},
			ctx,
		);
		await tasks.start({ split: true }, ctx);
		const { read, write } = await boardOf(task, ctx);
		const cards = await until(read.cards, (c) => c.length === 3, ctx);
		const first = cards.find((c) => c.number === 1)!;
		await write.start({ card: first.id, independent: true }, ctx);
		const started = await until(
			read.cards,
			(c) => c.some((k) => k.number === 1 && k.session !== null),
			within("worker", ctx),
		);
		const worker = started.find((c) => c.number === 1)!.session!;
		for (const subtask of [2, 3]) await tasks.claim({ subtask, assignee: worker }, ctx);
		const list = await ctx.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
		const thing = (await until(list.list, (l) => !!l.rows.length, ctx)).rows[0]!.thing as BoardId;
		await (await t.client({ kind: "worker", session: lead }, context)).root(async (root) => {
			const ref = await root.get(BoardKind.contract, { workspace: lead, thing });
			await withTicks(ref, "work")!.startRun(
				{ title: "Follow", goal: "Together", cards: cards.filter((c) => c.number !== 1).map((c) => c.id) },
				root,
			);
		}, context);
		await (await t.client({ kind: "worker", session: worker }, context)).root(async (root) => {
			const mine = await root.get(SessionTasks, { session: worker });
			for (let n = 0; n < 120 && (await control(worker)).answers.length < 2; n++) await pause(100);
			assert.equal((await control(worker)).answers.length, 2);
			await mine.comment({ subtask: 2, text: "Worker sees the assignment" }, root);
			assert.match((await mine.subscribe({ subtask: 2 }, root)).text, /Writer/);
			await mine.close({ subtask: 2, comment: "First evidence" }, root);
			assert.equal((await mine.read({ subtask: 3 }, root)).active, true);
			assert.equal((await mine.brief({}, root)).text, "", "delivery must not also inject a duplicate snapshot");
			for (let n = 0; n < 120 && (await control(lead)).answers.length < 2; n++) await pause(100);
			assert.equal((await control(lead)).answers.length, 2);
			assert.equal((await until(read.runs, () => true, ctx))[0]!.state, "active");
			await mine.close({ subtask: 3, comment: "Second evidence" }, root);
		}, context);
		await until(read.runs, (rs) => rs[0]?.state === "done", within("all received", ctx));
		assert.equal((await childrenOf(task, ctx)).filter((c) => c.kind === SessionWorkspace.name).length, 2);
	});
});

it("delivers once through overlapping watches, retains terminal updates and notifies both sides of transfer", async () => {
	await script(Array(20).fill("Noted."));
	await asOwner(async (ctx) => {
		const a = await newChat(ctx, "Owner"),
			b = await newChat(ctx, "Successor");
		const writer = await ctx.get(SessionTasks, { session: a });
		const { task } = await writer.save({ name: "Relay", separate: true }, ctx);
		const ticket = { task, subtask: 1 };
		await writer.add({ task, subtasks: [one] }, ctx);
		await writer.subscribe({ task }, ctx);
		await writer.subscribe(ticket, ctx);
		await writer.claim(ticket, ctx);
		await writer.comment({ ...ticket, text: "Three paths" }, ctx);
		for (let n = 0; n < 100 && !(await control(a)).answers.length; n++) await pause(100);
		assert.equal((await transcript(a)).match(/Three paths/g)?.length, 1);
		await writer.subscribe({ ...ticket, enabled: false }, ctx);
		await writer.subscribe({ task, enabled: false }, ctx);
		await writer.claim({ ...ticket, version: 1, assignee: b }, ctx);
		const successor = await ctx.get(SessionTasks, { session: b });
		await successor.close({ ...ticket, version: 2, comment: "Finished relay" }, ctx);
		await writer.close({ task }, ctx);
		await writer.comment({ task, text: "After completion" }, ctx);
		for (let n = 0; n < 100 && !(await control(b)).answers.length; n++) await pause(100);
		for (let n = 0; n < 80 && !(await transcript(a)).includes(b); n++) await pause(100);
		const prior = await transcript(a),
			current = await transcript(b);
		assert.ok(prior.includes(b), prior.slice(-1400));
		assert.ok(current.includes(b));
		assert.match(current, /Finished relay.*After completion/s);
		assert.doesNotMatch(prior, /Finished relay|After completion/);
	});
});

it("delivers approval and merge to the idle assignment without a second task or reply loop", async () => {
	await script([
		callAnswer("codemode", {
			code: `await tools.bash({command:'echo done > result && git add result && git commit -qm change'}); return await tools.kavii__board__board__ready({changed:'Added result',tests:'Read result'})`,
		}),
		...Array(12).fill("Noted."),
	]);
	await asOwner(async (ctx) => {
		const task = await make("Ship", { spec: "Deliver result" });
		const { settings, read } = await boardOf(task, ctx);
		await settings.configure({ config: { ...FIRST_CONFIG, publish: "local" } }, ctx);
		const { session } = await startIt(task, ctx);
		const req = await waiting(/Added result/, ctx);
		await withTicks(await ctx.get(Request, { request: req.request }), "respond")!.answer(
			{ answer: { land: true } as never },
			ctx,
		);
		const [done] = await until(
			read.cards,
			(cs) => {
				return !!cs[0]?.landed;
			},
			within("landing", ctx),
		);
		for (let i = 0; i < 100 && !(await transcript(session!)).includes(done!.landed!.commit); i++) await pause(100);
		const said = await transcript(session!);
		assert.match(said, /approval.*Landed in main/s);
		assert.equal(said.match(/Landed in main/g)?.length, 1);
		for (let i = 0; i < 100 && (await control(session!)).state !== "idle"; i++) await pause(100);
		const answers = (await control(session!)).answers.length;
		await pause(3200);
		assert.equal((await control(session!)).answers.length, answers);
	});
});

it("keeps the same Inbox question through an informational turn for the worker and a second reader", async () => {
	await script([
		callAnswer("codemode", { code: `return await tools.kavii__board__board__ask({question:'Which port?'})` }),
		...Array(16).fill("No action."),
	]);
	await asOwner(async (ctx) => {
		const task = await make("Ports", { spec: "Choose a port" });
		const { session } = await startIt(task, ctx);
		const request = await waiting(/Which port/, ctx);
		const reader = await newChat(ctx, "Observer");
		const tasks = await ctx.get(SessionTasks, { session: reader });
		await tasks.subscribe({ task }, ctx);
		await tasks.comment({ task, text: "Available locally" }, ctx);
		for (const who of [reader, session!]) {
			for (let n = 0; n < 100 && !(await transcript(who)).includes("Available locally"); n++) await pause(100);
			assert.equal((await transcript(who)).match(/Available locally/g)?.length, 1);
		}
		await pause(2000);
		assert.equal((await waiting(/Which port/, ctx)).request, request.request);
		const { read } = await boardOf(task, ctx);
		const [card] = await until(read.cards, () => true, ctx);
		assert.ok(card!.asking);
		assert.equal(card!.problem, null);
		await answer(/Which port/, "Use port 7421", ctx);
		for (const who of [reader, session!]) {
			for (let n = 0; n < 100 && !(await transcript(who)).includes("Use port 7421"); n++) await pause(100);
			assert.equal((await transcript(who)).match(/Use port 7421/g)?.length, 1);
		}
	});
});

it("deduplicates an accepted batch retried after restart before acknowledgement", async () => {
	await script(["Recorded.", "Duplicate."]);
	const task = await make("Retry", { spec: "Recover" });
	const session = await asOwner((ctx) => newChat(ctx, "Reader"));
	const deliver = () =>
		t.host.root(
			async (root) =>
				(await root.get(Updates, { session })).deliver(
					{ task, name: "Retry", id: "frozen", text: "Accepted batch" },
					root,
				),
			context,
		);
	await deliver();
	for (let i = 0; i < 100 && !(await control(session)).answers.length; i++) await pause(100);
	t = await t.restart(context);
	await deliver();
	await pause(1200);
	assert.equal((await transcript(session)).match(/Accepted batch/g)?.length, 1);
	assert.equal((await control(session)).answers.length, 1);
});

it("rechecks read access before sending a queued update", async () => {
	await script(["Hello.", "No access."]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx, "Reader");
		await say(chat, "Hello");
		const reader = await ctx.get(SessionTasks, { session: chat });
		const { task } = await reader.save({ name: "Access", separate: true }, ctx);
		await reader.subscribe({ task }, ctx);
		const list = await ctx.get(ThingsList, { workspace: chat, kind: TaskTools.name, from: "" });
		const [row] = (await until(list.list, (v) => !!v.rows.length, ctx)).rows;
		const tools = withTicks(
			await ctx.get(TaskTools.contract, { workspace: chat, thing: idOf(TaskTools, row!)! }),
			"edit",
		)!;
		await reader.comment({ task, text: "Not for delivery" }, ctx);
		await tools.switchTool({ tool: "read", on: false }, ctx);
		await pause(2500);
		assert.doesNotMatch(await transcript(chat), /Not for delivery/);
		assert.equal((await control(chat)).answers.length, 1);
	});
});

it("follows existing tasks as project and initiating leads across restart without double delivery", async () => {
	await script(Array(20).fill("Noted."));
	const { task, chat, projectChat } = await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const mine = await ctx.get(SessionTasks, { session: chat });
		const { task } = await mine.add({ name: "Old task", subtasks: [one] }, ctx);
		const { session: projectChat } = await (await ctx.get(ProjectLead, { project })).open({}, ctx);
		await mine.subscribe({ task }, ctx);
		await mine.comment({ task, subtask: 1, text: "Before restart" }, ctx);
		return { task, chat, projectChat };
	});
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		const mine = await ctx.get(SessionTasks, { session: chat });
		await mine.close({ task }, ctx);
		await mine.comment({ task, text: "After completion" }, ctx);
	});
	for (const session of [chat, projectChat]) {
		for (let n = 0; n < 100 && !(await transcript(session)).includes("After completion"); n++) await pause(100);
		const said = await transcript(session);
		assert.equal(said.match(/Before restart/g)?.length, 1);
		assert.equal(said.match(/After completion/g)?.length, 1);
		assert.ok(said.includes(JSON.stringify('{"closed":true}').slice(1, -1)));
	}
});

it("starts project agents once and assigns more tickets without changing their location", async () => {
	await script(Array(20).fill("Noted."));
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const { task } = await (await ctx.get(SessionTasks, { session: chat })).add(
			{ name: "App", subtasks: [one, one, one] },
			ctx,
		);
		const notes = await ctx.get(TaskNotes, { task });
		await (await ctx.get(SessionTasks, { session: chat })).start({ split: true }, ctx);
		const attempts = await Promise.allSettled([notes.assign({ subtask: 1 }, ctx), notes.assign({ subtask: 1 }, ctx)]);
		const started = attempts.filter((r) => r.status === "fulfilled");
		assert.equal(started.length, 1);
		const agent = started[0]!.value;
		const location = async (session: SessionId) =>
			(await until((await agentOf(session, ctx)).location, () => true, ctx))!.folder;
		const at = await location(agent);
		assert.ok(at.startsWith(`${folder}.worktrees/`), at);
		const shared = await notes.assign({ subtask: 2, shared: true }, ctx);
		assert.equal(await location(shared), folder);
		assert.equal(await notes.assign({ subtask: 3, existing: agent }, ctx), agent);
		// A run can follow work without creating a working card for the participant.
		const { read } = await boardOf(task, ctx);
		const cards = await until(read.cards, (cs) => cs.length === 3, ctx);
		const list = await ctx.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
		const thing = (await until(list.list, (l) => !!l.rows.length, ctx)).rows[0]!.thing as BoardId;
		await (await t.client({ kind: "worker", session: chat }, context)).root(async (root) => {
			const ref = await root.get(BoardKind.contract, { workspace: chat, thing });
			await withTicks(ref, "work")!.startRun(
				{ title: "Track", goal: "Two results", cards: cards.filter((c) => c.number !== 2).map((c) => c.id) },
				root,
			);
		}, context);
		const mine = await ctx.get(SessionTasks, { session: agent });
		await mine.close({ task, subtask: 3 }, ctx);
		await mine.close({ task, subtask: 1 }, ctx);
		await until(read.runs, (rs) => rs[0]?.state === "done", within("both results", ctx));
		assert.equal(await location(agent), at);
		assert.equal(git("worktree", "list").trim().split("\n").length, 2);
	});
});

it("does not silently share a checkout when helper worktree setup fails", async () => {
	await script([
		callAnswer("codemode", { code: `return tools.pi__subagents__tools__spawn({name:"isolated",task:"Ready"})` }),
		"Done.",
	]);
	await asOwner(async (ctx) => {
		await writeFile(join(folder, ".git/hooks/post-checkout"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
		git("config", "core.hooksPath", join(folder, ".git/hooks"));
		const session = await newChat(ctx);
		await say(session, "Delegate");
		for (let i = 0; i < 100 && !(await transcript(session)).includes("No helper started"); i++) await pause(50);
		assert.match(await transcript(session), /No helper started/);
		assert.equal((await until((await agentOf(session, ctx)).subagents, () => true, ctx)).rows.length, 0);
		assert.equal(git("worktree", "list").trim().split("\n").length, 1);
	});
});

it("spawns isolated or shared helpers without a board, then reuses one across tickets", async () => {
	await script([
		callAnswer("codemode", {
			code: `const spawn=tools.pi__subagents__tools__spawn;
 await spawn({name:"backend",task:"Ready"});
 await spawn({name:"shared",task:"Ready",location:null});
 return "spawned";`,
		}),
		...Array(20).fill("Ready."),
	]);
	await asOwner(async (ctx) => {
		const session = await newChat(ctx);
		await say(session, "Delegate");
		const agent = await agentOf(session, ctx);
		for (let i = 0; i < 120 && (await until(agent.subagents, () => true, ctx)).rows.length < 2; i++) await pause(100);
		const { rows } = await until(agent.subagents, () => true, ctx);
		assert.equal(rows.length, 2, (await transcript(session)).slice(-2200));
		const worker = rows.find((r) => r.name === "backend")!;
		assert.equal(rows.find((r) => r.name === "shared")!.location!.folder, folder);
		const isolated = worker.location!.folder;
		assert.ok(isolated.startsWith(`${folder}.worktrees/`), isolated);
		const cleanup = await ctx.get(Cleanup, {});
		const tree = (await cleanup.look({}, ctx)).trees.find((t) => t.path === isolated);
		assert.ok(tree);
		assert.ok(tree.chats.some((c) => c.session === session));
		assert.equal(tree.safe, false);
		await assert.rejects(
			cleanup.remove({ machine: tree.machine, path: tree.path, seen: tree.seen, lose: false }, ctx),
			/errorNotSafe/,
		);
		const tasks = await ctx.get(SessionTasks, { session });
		assert.equal((await tasks.list({}, ctx)).tasks.length, 0);
		const { task } = await tasks.add({ name: "Team", subtasks: [one, { title: "Second", body: "Second" }] }, ctx);
		const before = git("worktree", "list", "--porcelain");
		const a = await tasks.claim({ task, subtask: 1, assignee: "backend" as SessionId }, ctx);
		const b = await tasks.claim({ task, subtask: 2, assignee: a.assignee }, ctx);
		assert.equal(a.assignee, `${session}~${worker.conversation}`);
		await assert.rejects(tasks.close({ task, subtask: 2, version: b.version }, ctx));
		await tasks.close(
			{ task, subtask: 2, version: b.version, conversation: worker.conversation, comment: "Second first" },
			ctx,
		);
		await tasks.close({ task, subtask: 1, version: a.version, conversation: worker.conversation }, ctx);
		await tasks.comment({ task, subtask: 1, text: "Post completion update" }, ctx);
		for (let i = 0; i < 120 && !(await helperTranscript(a.assignee, ctx)).includes("Post completion update"); i++)
			await pause(100);
		assert.match(await helperTranscript(a.assignee, ctx), /Post completion update/);
		assert.equal(git("worktree", "list", "--porcelain"), before);
		assert.equal(
			(await until(agent.subagents, () => true, ctx)).rows.find((r) => r.name === "backend")?.location?.folder,
			isolated,
		);
	});
});

it("Pi 1.12 rejects setMain but an archived helper still accepts a composer send and edits its worktree", async () => {
	const helper = join(folder, "helper");
	git("worktree", "add", "-q", "-b", "helper", helper);
	await script([
		callAnswer("codemode", {
			code: `return await tools.pi__subagents__tools__spawn({name:"worker",location:{folder:${JSON.stringify(helper)}},task:"Say ready."})`,
		}),
		"Ready.",
		callAnswer("bash", { command: "echo marker >> archived-write" }),
		"Done.",
	]);
	await asOwner(async (ctx) => {
		const session = await newChat(ctx);
		await say(session, "Delegate");
		const agent = await agentOf(session, ctx);
		const { rows } = await until(agent.subagents, (a) => a.rows.length > 0, within("spawn", ctx));
		const conversation = rows[0]!.conversation;
		const answer = () =>
			t.host.root(
				async (root) => (await root.get(SessionControl, { session })).answer({ conversation, entries: 20 }, root),
				context,
			);
		for (let i = 0; i < 100 && !(await answer()).answers.length; i++) await pause(50);
		assert.equal((await answer()).answers.at(-1)?.text, "Ready.");
		await assert.rejects(withTicks(agent, "configure")!.setMain({ conversation }, ctx), /subagent/);
		await withTicks(agent, "archive")!.archiveAgent({ conversation, archived: true }, ctx);
		await until(agent.archivedSubagents, (a) => a.rows.length === 1, within("archive", ctx));
		// Let the archive follower process the change. This is a fresh send, not the tail of the original run.
		await pause(500);
		assert.equal((await answer()).state, "idle");
		const marker = () => readFile(join(helper, "archived-write"), "utf8").catch(() => "");
		assert.equal(await marker(), "");
		const talk = withTicks(await ctx.get(AgentConversation, { session, conversation }), "send")!;
		await talk.submit({ parts: ["Still writable?"], requestId: "after-archive", whenBusy: "followUp" }, ctx);
		for (let i = 0; i < 100 && !(await marker()); i++) await pause(50);
		const entries = await talk.entries!({ limit: 50, order: "ascending" }, ctx);
		assert.match(JSON.stringify(entries), /Still writable/);
		assert.equal(await marker(), "marker\n");
		assert.match(JSON.stringify(entries), /echo marker/);
		assert.equal((await until(agent.archivedSubagents, () => true, ctx)).rows.length, 1);
	});
});

async function helperTranscript(key: SessionId, ctx: Root) {
	const { session, conversation } = endpoint(key);
	const talk = withTicks(await ctx.get(AgentConversation, { session, conversation: conversation! }), "read")!;
	return JSON.stringify(await talk.entries({ limit: 100, order: "ascending" }, ctx));
}
it("isolates native sibling subscriptions and transfers the mailbox with the checkout", async () => {
	await script([
		callAnswer("codemode", {
			code: `const cwd=(await tools.bash({command:'pwd'})).output;
 const n=cwd.includes('/1-writer')?1:cwd.includes('/2-second')?2:0;
 if(!n)return 'Lead';
 const follow=tools.kavii__tasks__tools__subscribe;
 await follow({task:'External'});
 await follow({task:'External',enabled:false});
 await follow({task:'External',subtask:n});
 const ticket={task:'External',subtask:n};
 const {version}=await tools.kavii__tasks__tools__claim(ticket);
 if(n===2)await tools.kavii__tasks__tools__close({...ticket,version,comment:'Verified by sibling'});
 if(n===1)await follow({task:'External',subtask:3});
 const scope=await tools.pi__things__workspace__things({kind:'kavii__board__board'});
 const board=scope[0].thing;
 const sibling=(await tools.kavii__board__board__cards({board})).cards.find(c=>c.number!==n);
 try{await tools.kavii__board__board__progress({board,card:sibling.id,text:'forged sibling progress'});return 'bad ownership';}catch{}
 await tools.kavii__board__board__comment({board,card:sibling.id,text:'Shared evidence'});
 return await tools.kavii__board__board__wait_for({reason:"paused",text:"Ready for feedback"})`,
		}),
		...Array(40).fill("Noted."),
	]);
	const { task, other, chat, a, b, card } = await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task } = await tasks.add(
			{ name: "Native team", subtasks: [one, { title: "Second", body: "Own the other file." }] },
			ctx,
		);
		const { task: other } = await tasks.save({ name: "External", separate: true }, ctx);
		await tasks.add({ task: other, subtasks: [one, { title: "B", body: "B" }, { title: "C", body: "C" }] }, ctx);
		await tasks.start({ split: true }, ctx);
		const { read, write, manage } = await boardOf(task, ctx);
		const cards = await until(read.cards, (cs) => cs.length === 2, ctx);
		for (const c of cards) await write.start({ card: c.id }, ctx);
		const [first, second] = await until(
			read.cards,
			(cs) => cs.every((c) => !!c.session && !c.job),
			within("both native", ctx),
		);
		const a = first!.session!,
			b = second!.session!,
			card = first!.id;
		assert.equal(endpoint(a).session, chat);
		assert.equal(endpoint(b).session, chat);
		assert.notEqual(a, b);
		assert.notEqual(first!.worktree, second!.worktree);
		assert.equal((await childrenOf(task, ctx)).filter((c) => c.kind === SessionWorkspace.name).length, 1);
		await assert.rejects(manage.promote({ card, source: b }, ctx));
		await until(read.cards, (cs) => cs.every((c) => c.rest === "paused" && c.run === "idle"), within("paused", ctx));

		assert.equal((await tasks.read({ task: other, subtask: 1 }, ctx)).assignee, a);
		assert.equal((await tasks.read({ task: other, subtask: 2 }, ctx)).closed, true);
		await assert.rejects(tasks.close({ task: other, subtask: 1, conversation: endpoint(b).conversation }, ctx));
		for (const card of cards) {
			const { entries } = await read.card({ card: card.id }, ctx);
			assert.ok(entries.some((e) => e.text === "Shared evidence"));
		}
		await tasks.comment({ task: other, subtask: 1, text: "For one only" }, ctx);
		await tasks.comment({ task: other, subtask: 2, text: "For two only" }, ctx);
		for (let i = 0; i < 120 && !(await helperTranscript(b, ctx)).includes("For two only"); i++) await pause(100);
		for (let i = 0; i < 120 && !(await helperTranscript(a, ctx)).includes("For one only"); i++) await pause(100);
		assert.ok((await helperTranscript(a, ctx)).includes("For one only"));
		assert.ok(!(await helperTranscript(a, ctx)).includes("For two only"));
		assert.ok((await helperTranscript(b, ctx)).includes("For two only"));
		assert.ok(!(await helperTranscript(b, ctx)).includes("For one only"));
		assert.ok(!(await transcript(chat)).includes("For one only"));
		await writeFile(join(first!.worktree, "draft"), "unfinished");
		await pause(1500);
		await Promise.all([manage.promote({ card, source: a }, ctx), manage.promote({ card, source: a }, ctx)]);
		await tasks.comment({ task: other, subtask: 1, text: "In transit" }, ctx);
		return { task, other, chat, a, b, card };
	});
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		const { read, manage } = await boardOf(task, ctx);
		const cards = await until(
			read.cards,
			(cs) => cs.some((c) => c.predecessor === a || c.promotion?.error),
			within("promoted", ctx),
		);
		const promoted = cards.find((c) => c.id === card)!;
		assert.equal(promoted.promotion?.error, undefined);
		assert.equal(promoted.predecessor, a);
		const dest = promoted.session!;
		assert.notEqual(dest, chat);
		assert.equal(endpoint(dest).conversation, undefined);
		assert.equal(await readFile(join(promoted.worktree, "draft"), "utf8"), "unfinished");
		await manage.promote({ card, source: a }, ctx);
		assert.equal((await childrenOf(task, ctx)).filter((c) => c.kind === SessionWorkspace.name).length, 2);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		await tasks.comment({ task: other, subtask: 1, text: "After transfer" }, ctx);
		for (let i = 0; i < 140 && !(await transcript(dest)).includes("After transfer"); i++) await pause(100);
		const said = await transcript(dest);
		assert.equal(said.match(/After transfer/g)?.length, 1);
		assert.equal(said.match(/In transit/g)?.length, 1);
		assert.ok(said.includes("For one only"));
		assert.ok(!(await helperTranscript(a, ctx)).includes("After transfer"));
		assert.match(await transcript(chat), /Promoted to an independent session/);
		await assert.rejects(tasks.subscribe({ task: other, conversation: endpoint(a).conversation }, ctx), /retired/);
		assert.ok(!(await helperTranscript(b, ctx)).includes("After transfer"));
		const successor = await ctx.get(SessionTasks, { session: dest });
		await assert.rejects(
			tasks.close({ task: other, subtask: 1, conversation: endpoint(a).conversation }, ctx),
			/retired/,
		);
		await successor.close({ task: other, subtask: 1, comment: "Finished after handover" }, ctx);
		await successor.subscribe({ task: other, subtask: 3, enabled: false }, ctx);
		await tasks.comment({ task: other, subtask: 3, text: "Unsubscribed" }, ctx);
		await pause(1700);
		assert.ok(!(await transcript(dest)).includes("Unsubscribed"));
	});
});

it("fences the retired helper even if the native tool grant is restored", async () => {
	await script([
		callAnswer("codemode", {
			code: `return await tools.kavii__board__board__wait_for({reason:'paused',text:'Ready for feedback'})`,
		}),
		"Ready.",
		...Array(12)
			.fill([callAnswer("bash", { command: "if test -f trigger; then echo unsafe > retired-write; fi" }), "Done."])
			.flat(),
	]);
	await asOwner(async (ctx) => {
		const chat = await newChat(ctx);
		const tasks = await ctx.get(SessionTasks, { session: chat });
		const { task } = await tasks.add({ name: "Safe transfer", subtasks: [one] }, ctx);
		await tasks.start({ split: true }, ctx);
		const { read, write, manage } = await boardOf(task, ctx);
		const card = (await until(read.cards, (cs) => cs.length === 1, ctx))[0]!.id;
		await write.start({ card }, ctx);
		const [worker] = await until(
			read.cards,
			(cs) => cs[0]?.rest === "paused" && cs[0].run === "idle",
			within("idle", ctx),
		);
		const source = worker!.session!;
		const conversation = endpoint(source).conversation!;
		await manage.promote({ card, source }, ctx);
		await until(read.cards, (cs) => cs[0]?.predecessor === source, within("handoff", ctx));
		await pause(1800);
		await (await t.client({ kind: "worker", session: chat }, context)).root(async (root) => {
			const agent = await agentOf(chat, root);
			await withTicks(agent, "spawn")!.setTools({ conversation, tools: null }, root);
		}, context);
		await writeFile(join(worker!.worktree, "trigger"), "old conversation");
		const old = withTicks(await ctx.get(AgentConversation, { session: chat, conversation }), "send")!;
		await old.submit({ parts: ["Continue in the old helper"], requestId: "retired-tool", whenBusy: "followUp" }, ctx);
		for (let i = 0; i < 100 && !(await helperTranscript(source, ctx)).includes("handed off its assignment"); i++)
			await pause(75);
		assert.ok((await helperTranscript(source, ctx)).includes("handed off its assignment"));
		assert.equal(existsSync(join(worker!.worktree, "retired-write")), false);
	});
});
