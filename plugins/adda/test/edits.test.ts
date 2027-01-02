import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as ctx,
	idOf,
	PI_WORKSPACE,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../contract.ts";
import { ExternalReplies } from "../external.ts";
import { Pins } from "../pins.ts";
import { Find, firstPage } from "../search.ts";
import { currentSelection } from "../voice-check.ts";

it(
	"upgrades stored human messages, invalidates old pages and keeps bot authorship and retries",
	{ timeout: 30000 },
	async (t) => {
		// Seed a real Pi using the prior table declarations. No fake rows or mocked storage.
		const dir = await mkdtemp(join(tmpdir(), "adda-legacy-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const addon = join(dir, "plugins/adda");
		await cp(join(import.meta.dirname, "../../../package.json"), join(dir, "package.json"));
		await cp(join(import.meta.dirname, ".."), addon, { recursive: true });
		const file = join(addon, "server.ts");
		const current = await readFile(file, "utf8");
		const beforeFiles = current
			.replace(/const Rows = evolveTable\(RowsV4,.*;/, "const Rows = RowsV4;")
			.replace(/const Replies = evolveTable\(RepliesV5,.*;/, "const Replies = RepliesV5;")
			.replaceAll(/,\s*"file"/g, "");
		assert.ok(beforeFiles.includes("const Rows = RowsV4;") && beforeFiles.includes("const Replies = RepliesV5;"));
		const legacy = beforeFiles
			.replace("const Rows = RowsV4;", "const Rows = RowsV3;")
			.replace("const Replies = RepliesV5;", "const Replies = RepliesV4;")
			.replaceAll(/,\s*"mutation"/g, "");
		assert.ok(legacy.includes("const Rows = RowsV3;") && legacy.includes("const Replies = RepliesV4;"));
		await writeFile(file, legacy);
		let server = await testServer({ plugins: [dir] }, ctx);
		t.after(() => server.close(ctx));
		const admin = await owner(server, ctx);
		const { workspace, thing } = await (await server.client(admin, ctx)).root(async (c) => {
			const pi = await c.get(Workspace, { workspace: PI_WORKSPACE });
			const { workspace } = await pi.makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c);
			const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
			const thing = idOf(Log, (await until(list.list, (l) => !!l.rows.length, within("messages", c))).rows[0]!)!;
			return { workspace, thing };
		}, ctx);
		const peer = await person(server, { name: "Ann", in: [workspace], role: "participant" }, ctx);
		const viewer = await person(server, { name: "Lee", in: [workspace], role: "viewer" }, ctx);
		const scope = { workspace, thing };
		const original = {
			request: "original",
			text: `@${admin.name} PRIVATE_ORIGINAL`,
			mentions: [{ person: admin.person, name: admin.name, start: 0 }],
		};
		const response = { ...original, root: 1 };
		await (await server.client(peer, ctx)).root(async (c) => {
			const log = withTicks(await c.get(Log.contract, scope), "write")!;
			assert.equal(await log.send(original, c), 1);
			assert.equal(await log.reply(response, c), 1);
			await (await c.get(Pins, { workspace })).set!({ root: 1, active: true }, c);
		}, ctx);
		await server.host.root(async (c) => {
			await (await c.get(ExternalReplies, {})).publish(
				{
					...scope,
					root: 1,
					bot: workspace,
					person: peer.person,
					name: "Agent",
					text: "Bot reply",
					request: "bot",
				},
				c,
			);
		}, ctx);
		await writeFile(file, beforeFiles);
		server = await server.restart(ctx);
		const target = { kind: "post" as const, id: 1, revision: 0 };
		await (await server.client(viewer, ctx)).root(
			async (c) => assert.equal((await c.get(Log.contract, scope)).edit, undefined),
			ctx,
		);
		await (await server.client(admin, ctx)).root(async (c) => {
			const log = withTicks(await c.get(Log.contract, scope), "write")!;
			await assert.rejects(log.edit(target, c));
			await until(log.unread, (v) => v.filter((n) => n.mention).length === 2, within("old mentions", c));
			const pins = await c.get(Pins, { workspace });
			const find = await c.get(Find, { workspace });
			// Exercise the Voice preflight against real storage. No Voice plugin or audio request.
			const selection = async () => [
				(await log.older({ before: 2 }, c))[0]!,
				(await log.thread({ root: 1, before: 2 }, c))[0]!,
			];
			const initial = await selection();
			for (const row of initial) assert.ok(await currentSelection(log, row, c));
			const changes = await until(log.edits, () => true, c);
			assert.deepEqual(changes, []);
			await (await server.client(peer, ctx)).root(async (p) => {
				const author = withTicks(await p.get(Log.contract, scope), "write")!;
				await assert.rejects(author.edit({ ...target, text: " " }, p));
				await assert.rejects(author.edit({ ...target, kind: "reply", id: 2 }, p));
				const results = await Promise.allSettled(
					["corrected", "corrected again"].map((text) => author.edit({ ...target, text }, p)),
				);
				assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
				await author.edit({ ...target, kind: "reply", text: "new reply" }, p);
				assert.equal(await author.send(original, p), 1);
				assert.equal(await author.reply(response, p), 1);
				await assert.rejects(author.send({ ...original, text: "forged" }, p));
			}, ctx);
			await until(log.edits, (r) => r.length === 2, within("edits", c));
			await until(log.unread, (v) => !v.some((n) => n.mention), within("cleared mentions", c));
			await until(find.revision, (v) => v === 2, within("search revision", c));
			assert.deepEqual((await find.search({ ...firstPage, text: "PRIVATE_ORIGINAL" }, c)).hits, []);
			assert.match((await pins.previews({}, c))[0]!.excerpt, /corrected/);
			const patches = await log.patches(
				{
					targets: [
						{ kind: "post", id: 1 },
						{ kind: "reply", id: 1 },
					],
				},
				c,
			);
			assert.equal(patches.length, 2);
			const edited = await selection();
			for (const row of initial) assert.equal(await currentSelection(log, row, c), false);
			for (const row of edited) {
				assert.ok(await currentSelection(log, row, c));
				assert.equal(await currentSelection(log, { ...row, revision: 0 }, c), false);
			}
			const rows = await log.older({ before: 2 }, c);
			assert.equal(rows[0]?.revision, 1);
			assert.equal(rows[0]?.mentions, undefined);
			assert.doesNotMatch(
				JSON.stringify([rows, patches, await log.thread({ root: 1, before: 10 }, c)]),
				/digest|mutation|PRIVATE_ORIGINAL/,
			);
			await (await server.client(peer, ctx)).root(async (p) => {
				const author = withTicks(await p.get(Log.contract, scope), "write")!;
				await assert.rejects(author.edit(target, p));
				await author.edit({ ...target, revision: 1 }, p);
				await author.edit({ ...target, kind: "reply", revision: 2 }, p);
				await assert.rejects(author.edit({ ...target, revision: 3, text: "restore" }, p));
			}, ctx);
			for (const row of [...edited, ...(await selection())])
				assert.equal(await currentSelection(log, row, c), false);
			await assert.rejects(log.react({ kind: "post", id: 1, emoji: "👍", active: true }, c));
			assert.deepEqual(await pins.previews({}, c), []);
			await assert.rejects(pins.set!({ root: 1, active: true }, c));
			assert.deepEqual((await find.search({ ...firstPage, text: "deleted" }, c)).hits, []);
		}, ctx);
		// Pre-attachment edit digests must still accept identical text-only retries.
		await writeFile(file, current);
		server = await server.restart(ctx);
		await (await server.client(peer, ctx)).root(async (c) => {
			const log = withTicks(await c.get(Log.contract, scope), "write")!;
			assert.equal(await log.send(original, c), 1);
			assert.equal(await log.reply(response, c), 1);
			const upload = { name: "late.txt", data: Uint8Array.of(1) };
			await assert.rejects(log.send({ ...original, upload }, c));
			await assert.rejects(log.reply({ ...response, upload }, c));
			const root = (await log.older({ before: 2 }, c))[0]!;
			assert.equal(root.deleted, true);
			assert.equal(root.replies, 2);
			const thread = await log.thread({ root: 1, before: 5 }, c);
			assert.equal(thread[0]?.deleted, true);
			assert.ok(thread[1] && "bot" in thread[1]);
			assert.doesNotMatch(JSON.stringify([root, thread]), /digest|mutation|PRIVATE_ORIGINAL|corrected|new reply/);

			// A new subscription after a gap gets only bounded hints, not every change.
			for (let i = 0; i < 56; i++) {
				const id = await log.send({ request: `gap-${i}`, text: "old" }, c);
				await log.edit({ kind: "post", id, revision: 0, text: "updated" }, c);
			}
			const window = await until(log.edits, (v) => v.at(-1)?.version === 60, within("bounded hints", c));
			assert.equal(window.length, 50);
			assert.equal(window[0]?.version, 11);
			assert.ok(!window.some((v) => v.id === 1));
			const targets = [
				{ kind: "post" as const, id: 1 },
				{ kind: "reply" as const, id: 1 },
				{ kind: "post" as const, id: 2 },
			];
			assert.deepEqual(
				(await log.patches({ targets }, c)).map((r) => [r.deleted, r.revision]),
				[
					[true, 3],
					[true, 4],
					[false, 5],
				],
			);
			await assert.rejects(log.patches({ targets: Array(51).fill(targets[0]) }, c));
			const heldEdit = log.edit;
			await (await server.client(admin, ctx)).root(async (a) => {
				await (await a.get(Workspace, { workspace })).setRole!(
					{ party: { kind: "person", person: peer.person }, role: "viewer" },
					a,
				);
			}, ctx);
			await assert.rejects(heldEdit({ kind: "post", id: 2, revision: 5, text: "no longer allowed" }, c));
		}, ctx);
	},
);
