import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as ctx,
	idOf,
	type PiRoamPrincipal,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../../adda/contract.ts";
import { Direct } from "../../adda/dm.ts";
import { BoardKind } from "../../board/contract.ts";
import { setupCopy } from "../../board/test/script.ts";
import { Task, TaskNotes } from "../../tasks/contract.ts";
import { DiscussionTasks } from "../contract.ts";

type Root = Ctx<PiRoamPrincipal>;
it("only mutual readers see links; both writers are required, even after restart", { timeout: 20000 }, async (t) => {
	const setup = await setupCopy();
	t.after(() => rm(dirname(setup), { recursive: true, force: true }));
	// Keep the workspace contract imported by Tasks, not its optional vendor integration.
	const plugins = ["inbox", "board", "tasks", "adda", "adda-tasks"].map((name) => `plugins/${name}`);
	await writeFile(join(setup, "package.json"), JSON.stringify({ name: "setup", type: "module", chord: { plugins } }));
	let server = await testServer({ plugins: [setup] }, ctx);
	t.after(() => server.close(ctx));
	const host = await owner(server, ctx);
	const run = async <T>(who: PagePerson, fn: (c: Root) => Promise<T>) => (await server.client(who, ctx)).root(fn, ctx);
	const { workspace, task } = await server.host.root(async (c) => {
		const things = await c.get(Things, {});
		const at = { workspace: await things.pi({}, c), by: { kind: "person", person: host.person } as const };
		const { workspace } = await makeWorkspace(things, Channel, { ...at, name: "general", input: {} }, c);
		const { workspace: task } = await makeWorkspace(
			things,
			Task,
			{ ...at, name: "Release plan", input: { spec: "PRIVATE TASK MARKER" } },
			c,
		);
		return { workspace, task };
	}, ctx);
	const snapshot = () =>
		run(host, async (c) => {
			const notes = await c.get(TaskNotes, { task });
			const list = await c.get(ThingsList, { workspace: task, kind: BoardKind.name, from: "here" });
			const row = (await until(list.list, (r) => r.rows.length === 1, within("task board", c))).rows[0]!;
			const board = withTicks(
				await c.get(BoardKind.contract, { workspace: task, thing: idOf(BoardKind, row)! }),
				"read",
			)!;
			return {
				tracked: await until(notes.tracked, () => true, c),
				info: await until(board.info, () => true, c),
				cards: await until(board.cards, () => true, c),
			};
		});
	const before = await snapshot();
	const member = (name: string, places: WorkspaceId[]) =>
		person(server, { name, in: places, role: "participant" }, ctx);
	const ann = await member("Ann", [workspace, task]);
	const bob = await member("Bob", [workspace, task]);
	const pat = await member("Pat", [workspace]);
	const other = await member("Other", [task]);
	const post = async (c: Root, workspace: WorkspaceId) => {
		const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
		const row = (await until(list.list, (r) => r.rows.length === 1, within("log", c))).rows[0]!;
		const held = withTicks(await c.get(Log.contract, { workspace, thing: idOf(Log, row)! }), "write")!;
		await held.send({ text: "Discussion", request: "first" }, c);
	};
	const target = { task, root: 1 };
	const dm = await run(ann, async (c) => {
		await post(c, workspace);
		const dm = await (await c.get(Direct, {})).open({ scope: workspace, peer: bob.person }, c);
		await post(c, dm);
		for (const room of [workspace, dm]) {
			const ref = await c.get(DiscussionTasks, { workspace: room });
			await assert.rejects(ref.link({ ...target, root: 99 }, c));
			await ref.link(target, c);
			await ref.link(target, c);
			assert.deepEqual(await until(ref.links, (r) => r.length > 0, within("one shared link", c)), [target]);
		}
		return dm;
	});
	await run(host, async (c) => {
		await assert.rejects(c.get(DiscussionTasks, { workspace: dm }));
		const notes = await c.get(TaskNotes, { task });
		assert.deepEqual((await until(notes.tracked, () => true, c)).comments, []);
	});
	assert.deepEqual(await snapshot(), before, "no task, review, owner or board changes");
	await run(other, async (c) => assert.rejects(c.get(DiscussionTasks, { workspace })));
	await run(pat, async (c) => {
		const ref = await c.get(DiscussionTasks, { workspace });
		assert.deepEqual(await until(ref.links, () => true, c), []);
		await assert.rejects(ref.link(target, c));
	});
	// A valid root and readable task are not enough: test each missing write independently.
	for (const readOnly of [task, workspace]) {
		const reader = await member(readOnly === task ? "Task viewer" : "Room viewer", [workspace, task]);
		await run(host, async (h) =>
			(await h.get(Workspace, { workspace: readOnly })).setRole!(
				{ party: { kind: "person", person: reader.person }, role: "viewer" },
				h,
			),
		);
		await run(reader, async (c) => {
			const ref = await c.get(DiscussionTasks, { workspace });
			assert.deepEqual(await until(ref.links, (r) => !!r.length, within("read-only", c)), [target]);
			await assert.rejects(ref.link(target, c));
		});
	}
	server = await server.restart(ctx);
	await run(bob, async (c) => {
		const chat = await c.get(DiscussionTasks, { workspace });
		const pair = await c.get(DiscussionTasks, { workspace: dm });
		for (const ref of [chat, pair])
			assert.deepEqual(await until(ref.links, (r) => !!r.length, within("durable", c)), [target]);
		const party = { kind: "person", person: bob.person } as const;
		await run(host, async (h) => (await h.get(Workspace, { workspace: task })).unsetRole!({ party }, h));
		for (const ref of [chat, pair]) {
			await until(ref.links, (r) => !r.length, within("hidden", c));
			await assert.rejects(ref.link(target, c));
		}
		await run(host, async (h) => (await h.get(Workspace, { workspace })).unsetRole!({ party }, h));
		await until(chat.state, (s) => s.kind === "ended" || s.kind === "failed", within("room revoked", c));
	});
});
