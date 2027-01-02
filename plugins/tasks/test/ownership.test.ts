import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { type BoardId, BoardKind } from "../../board/contract.ts";
import { shownIn } from "../../board/shared/cards.ts";
import { setupCopy } from "../../board/test/script.ts";
import { SessionTasks } from "../contract.ts";
import { columnOf, subtaskColumnOf, taskStart } from "../facts.ts";

it("races claims, fences stale evidence even after a round trip, and accepts independent results in either order", async () => {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "claims-")));
	const server = await testServer({ plugins: [await setupCopy()] }, context);
	try {
		const sessions = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			const by = { kind: "person", person: await things.owner({}, ctx) } as const;
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{
					workspace: await things.pi({}, ctx),
					name: "Project",
					input: { machine, folder: ids.folder(folder) },
					by,
				},
				ctx,
			);
			const chat = async (name: string) =>
				sessionOf(
					(await makeWorkspace(things, SessionWorkspace, { workspace, name, input: {}, by }, ctx)).workspace,
				);
			return [await chat("One"), await chat("Two")];
		}, context);
		const person = await server.client(await owner(server, context), context);
		await person.root(async (ctx) => {
			const agents = await Promise.all(sessions.map((session) => ctx.get(SessionTasks, { session })));
			const { task } = await agents[0]!.save({ name: "Queue", separate: true, shaped: true }, ctx);
			await agents[0]!.add(
				{
					task,
					subtasks: [
						{ title: "A", body: "First" },
						{ title: "B", body: "Next" },
					],
				},
				ctx,
			);
			const a = { task, subtask: 1 },
				b = { task, subtask: 2 };
			const race = await Promise.allSettled(agents.map((agent) => agent.claim(a, ctx)));
			assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
			const i = race.findIndex((r) => r.status === "fulfilled");
			const first = agents[i]!,
				other = agents[1 - i]!;
			assert.equal((await first.read(a, ctx)).assignee, sessions[i]);
			await other.subscribe(a, ctx);
			await assert.rejects(other.close({ ...a, version: 1, comment: "Not mine" }, ctx));
			await assert.rejects(other.claim({ ...a, version: 1 }, ctx));
			await assert.rejects(first.start({ task }, ctx));
			const list = await ctx.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
			const thing = (await until(list.list, (l) => !!l.rows.length, ctx)).rows[0]!.thing as BoardId;
			const board = withTicks(await ctx.get(BoardKind.contract, { workspace: task, thing }), "write")!;
			const cards = await until(board.cards, (c) => c.length === 2, ctx);
			const item = cards.find((c) => c.number === 1)!;
			const card = item.id;
			const now = { cards, desks: [], runs: [], orchestrator: await until(board.orchestrator, () => true, ctx) };
			assert.equal(taskStart(now), "reserved");
			const listed = async () => (await first.list({ closed: true }, ctx)).tasks[0]!;
			const tracked = { shaped: true, closed: false, comments: [], labels: [], after: [], told: false };
			const { statuses } = await until(board.info, () => true, ctx);
			assert.equal((await listed()).started, false);
			assert.equal((await listed()).column, "running");
			assert.equal(columnOf(now, tracked, 1), "needs");
			assert.equal(shownIn(item, statuses), statuses.find((s) => s.stage === "working")!.id);
			assert.equal(subtaskColumnOf(item, statuses), "running");
			const passive = { ...item, assignee: undefined };
			assert.equal(columnOf({ ...now, cards: [passive] }, tracked, 0), "shaped");
			assert.equal(taskStart({ ...now, cards: [passive] }), "available");
			assert.equal(taskStart({ ...now, cards: [{ ...passive, autoStart: true }] }), "reserved");
			assert.equal(taskStart({ ...now, cards: [{ ...passive, session: sessions[i]! }] }), "started");
			await assert.rejects(board.start({ card }, ctx));
			await assert.rejects(board.change({ card, change: { autoStart: true } }, ctx));
			const second = await first.claim({ ...a, version: 1, assignee: sessions[1 - i]! }, ctx);
			assert.equal(second.version, 2);
			await assert.rejects(first.close({ ...a, version: 1, comment: "Late evidence" }, ctx));
			const back = await other.claim({ ...a, version: 2, assignee: sessions[i]! }, ctx);
			await assert.rejects(first.close({ ...a, version: 1, comment: "Too late" }, ctx));
			await assert.rejects(first.close(a, ctx));
			assert.deepEqual((await first.read(a, ctx)).comments, []);
			await first.claim(b, ctx);
			assert.equal((await first.read(b, ctx)).active, true);
			await first.close(b, ctx);
			assert.equal((await listed()).column, "running");
			await first.close({ ...a, version: back.version, comment: "Verified" }, ctx);
			assert.equal((await first.read(a, ctx)).comments[0]!.text, "Verified");
			assert.equal((await first.read(b, ctx)).closed, true);
			assert.equal((await listed()).column, "done");
			await first.add(
				{
					task,
					subtasks: [
						{ title: "Earlier", body: "New" },
						{ title: "Third", body: "New" },
						{ title: "Current", body: "In progress" },
					],
				},
				ctx,
			);
			assert.equal((await listed()).column, "running", "partial completion survives between claims");
			await first.claim({ task, subtask: 5 }, ctx);
			await first.claim({ task, subtask: 4 }, ctx);
			await other.claim({ task, subtask: 3, assignee: sessions[i]! }, ctx);
			const progress = await listed();
			assert.equal(progress.started, false);
			assert.equal(progress.subtasks.filter((s) => s.state === "running" && s.assignee === sessions[i]).length, 3);
			assert.equal((await first.read({ task, subtask: 4 }, ctx)).active, true);
			assert.equal((await first.read({ task, subtask: 3 }, ctx)).active, true);
		}, context);
	} finally {
		await server.close(context);
		await rm(folder, { recursive: true, force: true });
	}
});
