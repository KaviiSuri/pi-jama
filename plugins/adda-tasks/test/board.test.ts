import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../../adda/contract.ts";
import { BoardKind } from "../../board/contract.ts";
import { Task } from "../../tasks/contract.ts";
import { DiscussionTasks } from "../contract.ts";
import { grouped, mine } from "../linked.ts";
import { fixture } from "./fixture.ts";

type Root = Ctx<PiRoamPrincipal>;
it(
	"one board across projects, following the last visible link and native people assignments",
	{ timeout: 20000 },
	async (t) => {
		let server = await testServer({ plugins: [await fixture(t)] }, ctx);
		t.after(() => server.close(ctx));
		const host = await owner(server, ctx);
		const run = async <T>(who: PagePerson, fn: (c: Root) => Promise<T>) =>
			(await server.client(who, ctx)).root(fn, ctx);
		const { design, launch, plan, docs, hidden } = await server.host.root(async (c) => {
			const things = await c.get(Things, {});
			const at = { workspace: await things.pi({}, c), by: { kind: "person", person: host.person } as const };
			const machine = (await c.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			const project = async (name: string) => {
				const folder = await realpath(await mkdtemp(join(tmpdir(), "adda-project-")));
				t.after(() => rm(folder, { recursive: true, force: true }));
				return (
					await makeWorkspace(things, Project, { ...at, name, input: { folder: ids.folder(folder), machine } }, c)
				).workspace;
			};
			const task = async (workspace: WorkspaceId, name: string) =>
				(await makeWorkspace(things, Task, { ...at, workspace, name, input: { shaped: true } }, c)).workspace;
			const channel = async (name: string) =>
				(await makeWorkspace(things, Channel, { ...at, name, input: {} }, c)).workspace;
			const product = await project("Product");
			const site = await project("Website");
			return {
				design: await channel("design"),
				launch: await channel("launch"),
				plan: await task(product, "Release plan"),
				docs: await task(site, "Update docs"),
				hidden: await task(site, "PRIVATE TASK"),
			};
		}, ctx);
		const ann = await person(server, { name: "Ann", in: [design, launch, plan, docs], role: "participant" }, ctx);
		const board = async (c: Root, workspace: WorkspaceId) => {
			const list = await c.get(ThingsList, { workspace, kind: BoardKind.name, from: "here" });
			const row = (await until(list.list, (r) => !!r.rows.length, within("board", c))).rows[0]!;
			return withTicks(await c.get(BoardKind.contract, { workspace, thing: idOf(BoardKind, row)! }), "write")!;
		};
		await run(host, async (c) => {
			for (const workspace of [design, launch]) {
				const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
				const row = (await until(list.list, (r) => !!r.rows.length, within("log", c))).rows[0]!;
				const log = withTicks(await c.get(Log.contract, { workspace, thing: idOf(Log, row)! }), "write")!;
				const root = await log.send({ text: "Scope", request: "first" }, c);
				const ref = await c.get(DiscussionTasks, { workspace });
				for (const task of workspace === design ? [plan, hidden] : [plan, docs]) await ref.link({ root, task }, c);
			}
			await (await board(c, docs)).create(
				{ cards: [{ title: "Refresh examples", mine: true, begin: "backlog" }] },
				c,
			);
		});
		await run(ann, async (c) => {
			const held = await board(c, plan);
			await held.create(
				{
					cards: [
						{ title: "Confirm date", mine: true, begin: "backlog" },
						{ title: "Send invitations", blockedBy: ["#1"], begin: "backlog" },
					],
				},
				c,
			);
			const cards = await until(held.cards, (r) => r.length === 2, within("two cards", c));
			assert.deepEqual(
				cards.filter((card) => mine(card, ann.person)).map((card) => card.title),
				["Confirm date", "Send invitations"],
			);
			assert.ok(!mine({ ...cards[0]!, archived: true }, ann.person));
			assert.ok(mine({ ...cards[0]!, responsible: null }, ann.person));
			assert.ok(!mine(cards[1]!, host.person));
		});
		server = await server.restart(ctx);
		await run(ann, async (c) => {
			const first = await c.get(DiscussionTasks, { workspace: design });
			const second = await c.get(DiscussionTasks, { workspace: launch });
			const a = {
				workspace: design,
				name: "design",
				links: await until(first.links, (r) => !!r.length, within("design", c)),
			};
			const b = {
				workspace: launch,
				name: "launch",
				links: await until(second.links, (r) => r.length === 2, within("launch", c)),
			};
			const all = grouped([a, b]);
			assert.equal(all.size, 2);
			assert.ok(!all.has(hidden));
			assert.equal(all.get(plan)?.length, 2);
			const revoke = (workspace: WorkspaceId) =>
				run(host, async (h) =>
					(await h.get(Workspace, { workspace })).unsetRole!({ party: { kind: "person", person: ann.person } }, h),
				);
			await revoke(design);
			await until(first.state, (s) => s.kind === "failed" || s.kind === "ended", within("lost room", c));
			assert.deepEqual(grouped([b]).get(plan), [{ workspace: launch, name: "launch", root: 1 }]);
			await revoke(plan);
			const remaining = await until(second.links, (r) => r.length === 1, within("lost task", c));
			assert.deepEqual([...grouped([{ ...b, links: remaining }]).keys()], [docs]);
		});
	},
);
