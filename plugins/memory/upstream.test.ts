import assert from "node:assert/strict";
import { it } from "node:test";
import { masked, worthLooking } from "./masking.ts";
import { ABOUT_MAX, parseNote } from "./notes.ts";
export const ABOUT = `---
type: memory
scope: global
---
# About Sam

## Who
- Sam runs a small tea shop and a bakery. (you, 2026-10-02)
- Explain things in short words. (you, 2026-11-20)
`;

export const BAKERY = `---
type: memory
scope: project
folders:
  - "~/projects/bakery"
  - "~/shared/bakery"
retired:
  - "~/projects/old-bakery"
---
# Bakery

## Always
- The bakery opens at seven. (you, 2026-12-01)

## Details
### Oven
- The oven is a Miwe and needs forty minutes. (file, 2026-11-05)
- Invoices for flour go to the new account. (you, 2026-12-10)

## History
- Flour: bought from Rivers, now from the mill. (you, 2026-11-01)
`;
it("reads lines with their origin and date, and leaves the history out", () => {
	const note = parseNote("Projects/Bakery.md", BAKERY)!;
	assert.deepEqual([note.kind, note.title, note.problem, note.over], ["project", "Bakery", "", 0]);
	assert.deepEqual(note.folders, ["~/projects/bakery", "~/shared/bakery"]);
	assert.deepEqual(note.retired, ["~/projects/old-bakery"]);
	assert.equal(note.told, "- The bakery opens at seven. (you, 2026-12-01)");
	assert.deepEqual(
		note.lines.map(({ by, date, always }) => [by, date, always]),
		[
			["you", "2026-12-01", true],
			["file", "2026-11-05", false],
			["you", "2026-12-10", false],
		],
	);
	assert.ok(!note.lines.some(({ text }) => text.includes("Rivers")));
});

it("takes a line without a date, says how much too long a note is, and gives it whole", () => {
	const note = parseNote("About me.md", `${ABOUT}- Likes rye.\n- ${"x".repeat(ABOUT_MAX)}\n`)!;
	assert.deepEqual([note.lines.at(-2)!.by, note.lines.at(-2)!.date], ["", ""]);
	assert.ok(note.over > 0);
	assert.ok(note.told.endsWith("x".repeat(100)));
});

it("goes on with broken frontmatter and says what is wrong", () => {
	const open = parseNote("Projects/A.md", "---\nfolders: [~/a]\n## Always\n- One. (you, 2026-01-01)\n")!;
	assert.match(open.problem, /has no end/);
	assert.equal(open.lines.length, 1);
	const odd = parseNote("Projects/B.md", '---\n{{\nfolders: ["~/a", ~/b]\n---\n## Always\n- One.\n')!;
	assert.match(odd.problem, /can't be read: \{\{/);
	assert.deepEqual(odd.folders, ["~/a", "~/b"]);
	assert.equal(parseNote("To settle.md", "---\ntype: memory-questions\n---\n- Which?\n"), undefined);
});
it("takes out secrets, also those without a known form, and leaves ordinary text", () => {
	// Made up, in the three forms the study's masking missed, and a few others.
	for (const [text, secret] of [
		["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", "aB3dE5fG7hJ9"],
		["here is the api token 1b2c3d4e-1111-2222-3333-444455556666", "1b2c3d4e"],
		["username is sam_1 and password is teapot", "teapot"],
		["the password: hunter22 works", "hunter22"],
		["passcode = Summer2026!", "Summer2026"],
		["PIN is 4821 for the phone", "4821"],
		['{"password": "hunter22"}', "hunter22"],
		['"client_secret": "Zq8wLm2x9Ra"', "Zq8wLm2x9Ra"],
		["ADMIN_TOKEN: sup3rs3cret", "sup3rs3cret"],
		["SMTP_PASS=s3cretpw", "s3cretpw"],
		["the password for the admin panel is Summer2026!", "Summer2026"],
		["the password of the router is Summer2026!", "Summer2026"],
		["my password is now hunter22", "hunter22"],
		["postgres://admin:S3cretPw9@db:5432/app", "S3cretPw9"],
		["passwords: hunter22", "hunter22"],
		["use sk-or-v1-abcdef0123456789abcdef", "abcdef0123"],
		["key 9fA3kQ7zLm2Xw8RtYb4N please", "9fA3kQ7zLm2X"],
		["write to jane@example.com or +1 202 555 0143", "jane@example"],
	] as const)
		assert.ok(!masked(text).includes(secret), `${text} -> ${masked(text)}`);
	for (const text of [
		"Change the password screen so that the key moments stand out",
		"open ~/projects/bakery/openspec/changes/2026-12-22-new-oven/design.md",
		"/home/sam/Documents/vault/Projects/v2/plan.md and iPhone15ProMaxSimulator",
		"The key is that we ship, and the token is worth more than the secret is old",
		"The password is not needed here, the password field is empty and tests pass",
		"DEV-40: the PIN screen comes in version 2026.12.22, see D-7",
		"the token launch is in February and secret sauce stays secret",
	])
		assert.equal(masked(text), text);
});

it("looks nothing up for a go-ahead or a bare secret", () => {
	for (const text of [
		"yes, continue",
		"ok go ahead and do it please",
		"1",
		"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",
		"Alright, that looks great, continue",
	])
		assert.equal(worthLooking(text), false, text);
	assert.equal(worthLooking("Send the invoice for the flour"), true);
});
