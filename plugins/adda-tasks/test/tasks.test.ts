import assert from "node:assert/strict";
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
import { Groups } from "../../adda/group.ts";
import { BoardKind } from "../../board/contract.ts";
import { Task, TaskNotes } from "../../tasks/contract.ts";
import { DiscussionTasks } from "../contract.ts";
import { fixture } from "./fixture.ts";

type Root = Ctx<PiRoamPrincipal>;
it("only mutual readers see links; both writers are required, even after restart", { timeout: 20000 }, async (t) => {
	let server = await testServer({ plugins: [await fixture(t)] }, ctx);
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
	const { dm, group } = await run(ann, async (c) => {
		await post(c, workspace);
		const dm = await (await c.get(Direct, {})).open({ scope: workspace, peer: bob.person }, c);
		await post(c, dm);
		const group = await (await c.get(Groups, {})).open({ scope: workspace, peers: [bob.person, pat.person] }, c);
		await post(c, group);
		for (const room of [workspace, dm, group]) {
			const ref = await c.get(DiscussionTasks, { workspace: room });
			await assert.rejects(ref.link({ ...target, root: 99 }, c));
			await ref.link(target, c);
			await ref.link(target, c);
			assert.deepEqual(await until(ref.links, (r) => r.length > 0, within("one shared link", c)), [target]);
		}
		return { dm, group };
	});
	await run(host, async (c) => {
		await assert.rejects(c.get(DiscussionTasks, { workspace: dm }));
		await assert.rejects(c.get(DiscussionTasks, { workspace: group }));
		const notes = await c.get(TaskNotes, { task });
		assert.deepEqual((await until(notes.tracked, () => true, c)).comments, []);
	});
	assert.deepEqual(await snapshot(), before, "no task, review, owner or board changes");
	await run(other, async (c) => assert.rejects(c.get(DiscussionTasks, { workspace })));
	await run(pat, async (c) => {
		const privateLinks = await c.get(DiscussionTasks, { workspace: group });
		assert.deepEqual(await until(privateLinks.links, () => true, c), []);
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
		const shared = await c.get(DiscussionTasks, { workspace: group });
		for (const ref of [chat, pair, shared])
			assert.deepEqual(await until(ref.links, (r) => !!r.length, within("durable", c)), [target]);
		const party = { kind: "person", person: bob.person } as const;
		await run(host, async (h) => (await h.get(Workspace, { workspace: task })).unsetRole!({ party }, h));
		for (const ref of [chat, pair, shared]) {
			await until(ref.links, (r) => !r.length, within("hidden", c));
			await assert.rejects(ref.link(target, c));
		}
		await run(host, async (h) => (await h.get(Workspace, { workspace })).unsetRole!({ party }, h));
		await until(chat.state, (s) => s.kind === "ended" || s.kind === "failed", within("room revoked", c));
	});
});
