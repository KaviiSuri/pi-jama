// A project's board as a person gets to it and sees it: its chats are cards, the lead's isn't, an archived one is gone.
// With SHOTS set to a folder it leaves pictures there.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	sessionOf,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { setupCopy } from "../../board/test/script.ts";
import { ProjectLead, SessionTasks } from "../contract.ts";

const ROOT = await setupCopy();
const SHOTS = process.env.SHOTS;

it("shows a project's chats as cards, from the button on the project's page", async () => {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "board-")));
	const page = await openPage(
		{
			plugins: [ROOT],
			as: owner,
			viewport: { width: 1280, height: 800, phone: false },
			allowWarnings: "other plugins of this setup",
			ownServer: "it makes a project",
		},
		context,
	);
	try {
		const { host } = page.server;
		const person = await page.server.client(await owner(page.server, context), context);
		const { project, first } = await host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			const by = { kind: "person", person: await things.owner({}, ctx) } as const;
			const input = { folder: ids.folder(folder), machine };
			const at = { workspace: await things.pi({}, ctx), name: "Garden", input, by };
			const project: WorkspaceId = (await makeWorkspace(things, Project, at, ctx)).workspace;
			const chat = async (name: string, workspace = project): Promise<SessionId> =>
				sessionOf(
					(await makeWorkspace(things, SessionWorkspace, { workspace, name, input: {}, by }, ctx)).workspace,
				);
			const first = await chat("Water the plants");
			await chat("Plant a tree");
			await chat("Buy seeds", at.workspace);
			return { project, first };
		}, context);
		const { session: lead } = await person.root(
			async (ctx) => (await ctx.get(ProjectLead, { project })).open({}, ctx),
			context,
		);
		const { browser } = page;
		const cards = `[...document.querySelectorAll("[data-chat-card]")]`;
		await page.open(`/at/w/${project}?from=${CodingApp}`);
		await browser.wait(`document.querySelector("[data-open-board]") !== null`);
		await browser.click("[data-open-board]");
		await browser.wait(`document.querySelectorAll("[data-column=idle] [data-chat-card]").length === 2`);
		assert.equal(await browser.evaluate(`${cards}.length`), 2, "two chats, each once");
		assert.equal(await browser.evaluate(`${cards}.some((card) => card.dataset.chatCard === "${lead}")`), false);
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/board.png`);

		await person.root(async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: project });
			await withTicks(place, "move")!.archiveWorkspace({ workspace: first, archived: true }, ctx);
		}, context);
		await browser.wait(`${cards}.length === 1`);
		assert.match(await browser.text("[data-chat-card]"), /Plant a tree.*Chat/s);
		const boards = `[...document.querySelectorAll("nav a")].filter((row) => row.textContent.trim() === "Board")`;
		assert.equal(await browser.evaluate(`${boards}.length`), 2, "Global's and the project's, in the sidebar");

		await page.open(`/?app=${CodingApp}`);
		await browser.wait(`document.querySelector("[data-open-board]") !== null`);
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/start.png`);
		await browser.click("[data-open-board]");
		await browser.wait(`document.querySelector("[data-tasks] h1")?.textContent === "Global"`);
		await browser.wait(`${cards}.length === 1`);
		assert.match(await browser.text("[data-chat-card]"), /Buy seeds/);
		if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/global.png`);
		await browser.click("[data-chat-card]");
		await browser.wait(`document.querySelector("[data-tasks]") === null && location.pathname.includes("/w/")`);
		// The task still owns the chat, but the rail shows one session and progress opens its board.
		const { task, session } = await person.root(async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: project });
			const session = sessionOf(
				(await place.makeWorkspace!({ kind: SessionWorkspace.name, name: "Garden cleanup", input: {} }, ctx))
					.workspace,
			);
			const tasks = await ctx.get(SessionTasks, { session });
			const result = await tasks.add(
				{ name: "Cleanup", subtasks: [{ title: "Buy pots", body: "Get two pots." }] },
				ctx,
			);
			return { ...result, session };
		}, context);
		await page.open(`/at/w/${session}?app=${CodingApp}`);
		const progress = `[data-task-progress="${task}"]`;
		await browser.wait(`document.querySelector('${progress}')?.textContent === "0/1"`);
		assert.equal(
			await browser.evaluate(`document.querySelector('[data-coding-row="${task}"]').getClientRects().length`),
			0,
		);
		await browser.click(progress);
		await browser.wait(`document.querySelector("[data-kanban-board] [data-card]") !== null`);
		const card = await browser.evaluate<string>(`document.querySelector("[data-card]").dataset.card`);
		await page.open(`/at/w/${task}/-/~card/${card}?app=${CodingApp}`);
		await browser.wait(
			`location.pathname.includes("/~side/kavii.tasks.board/~card/${card}") && document.querySelector('[data-panel="${card}"]') !== null`,
		);
		assert.equal(await browser.evaluate(`document.querySelectorAll("[data-panel]").length`), 1);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
		await rm(folder, { recursive: true, force: true });
	}
});
