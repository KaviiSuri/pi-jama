// The box as its owner sees it: the count in the sidebar, the page, and a complaint marked as fixed. With SHOTS set to a
// folder it leaves pictures there.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { openPage, owner, TEST_MODEL_PROVIDER, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { setupCopy } from "../../../derived/board/test/script.ts";
import { ComplaintsPage } from "../contract.ts";

const ROOT = await setupCopy();
const SHOTS = process.env.SHOTS;
const COMPLAINTS = [
	{
		about: "kavii__tasks__tools__start",
		problem: "I called start({}) and expected a worktree. It answered nothing, so I called it twice.",
		cost: "detour",
		idea: "Say in the answer that the turn ends here.",
	},
	{
		about: "kavii__tasks__tools__start",
		problem: "It refused with “The chat has unsaved work” but didn't say which files.",
		cost: "blocked",
	},
	{
		about: "AGENTS.md",
		problem: "It says to read long-term-memory.md, which holds one line and no headings that are filled in.",
		cost: "annoyance",
	},
];

it("shows complaints to the owner, most serious first, and lets them mark one as fixed", async () => {
	const page = await openPage(
		{
			plugins: [ROOT, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: { width: 1280, height: 800, phone: false },
			allowWarnings: "other plugins of this setup",
			ownServer: "a worker of its own is linked to it",
		},
		context,
	);
	try {
		await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			await makeThing(
				things,
				ComplaintsPage,
				{
					workspace: await things.pi({}, ctx),
					name: "Complaints",
					input: {},
					by: { kind: "person", person: await things.owner({}, ctx) },
				},
				ctx,
			);
		}, context);
		const h = await testHarness(page.server, { plugins: [ROOT] }, context);
		try {
			const code = `for (const each of ${JSON.stringify(COMPLAINTS)}) await tools.kavii__complaints__triage__complain(each);`;
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			await h.ask("Go on.", context);
			const { browser } = page;
			const shot = async (name: string) => {
				if (SHOTS !== undefined) await browser.screenshot(`${SHOTS}/${name}.png`);
			};
			await page.open("/");
			const tile = `[...document.querySelectorAll("a")].find((each) => each.textContent.includes("Complaints (2)"))`;
			await browser.wait(tile);
			await shot("home");
			await browser.evaluate(`${tile}.click()`);
			await browser.wait(`document.querySelectorAll("[data-complaint]").length === 2`);
			await page.open(`/?app=${CodingApp}`);
			await browser.wait(`document.querySelector("[data-complaints-count]")?.textContent === "2"`);
			await browser.click(`:has(> a):has([data-complaints-count]) > a`);
			await browser.wait(`document.querySelectorAll("[data-complaint]").length === 2`);
			await browser.settled("[data-complaints]");
			assert.match(await browser.text("[data-complaint]"), /tasks__tools__start.*Blocked · 2 times.*unsaved work/s);
			await shot("open");
			await browser.click("[data-complaint] button");
			await browser.wait(`document.querySelectorAll("[data-complaint]").length === 1`);
			assert.match(await browser.text("[data-complaint]"), /AGENTS\.md/);
			await browser.click("[data-complaints] fieldset button:last-child");
			await browser.wait(`document.querySelector("[data-complaint]")?.textContent.includes("tasks__tools__start")`);
			await shot("fixed");
			await browser.size({ width: 390, height: 800, phone: true });
			await browser.click("[data-complaints] fieldset button:first-child");
			await browser.wait(`document.querySelector("[data-complaint]")?.textContent.includes("AGENTS.md")`);
			await shot("phone");
			await browser.size({ width: 1280, height: 800, phone: false });
			const row = `document.querySelector("[data-complaints-row]") !== null`;
			await browser.wait(`!(${row})`);
			await browser.click("[data-coding-things-switch]");
			await browser.click("[data-coding-things-switch]");
			await browser.wait(row);
			await page.open(`/?app=${CodingApp}`);
			await browser.click("[data-complaints-row]");
			await browser.wait(`document.querySelectorAll("[data-complaint]").length === 1`);
			await shot("things-off");
			assert.deepEqual(browser.errors, []);
		} finally {
			await h.close(context);
		}
	} finally {
		await page.close(context);
	}
});
