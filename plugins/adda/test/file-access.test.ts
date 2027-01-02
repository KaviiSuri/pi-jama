import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as ctx,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { attachmentLimit, type Upload } from "../attachment.ts";
import { Channel, Log } from "../contract.ts";
import { Direct } from "../dm.ts";
import { Groups } from "../group.ts";

type Root = Ctx<PiRoamPrincipal>;
it(
	"attachment downloads follow the live Log, exact message, roster and deletion across restart",
	{ timeout: 20000 },
	async (t) => {
		let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
		t.after(() => server.close(ctx));
		const admin = await owner(server, ctx);
		const run = async <T>(who: PagePerson, f: (c: Root) => Promise<T>) =>
			(await server.client(who, ctx)).root(f, ctx);
		const scope = await run(
			admin,
			async (c) =>
				(
					await (
						await c.get(Workspace, { workspace: PI_WORKSPACE })
					).makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c)
				).workspace,
		);
		const member = (name: string) => person(server, { name, in: [scope], role: "participant" }, ctx);
		const ann = await member("Ann"),
			bob = await member("Bob"),
			pat = await member("Pat");
		const pair = await run(ann, async (c) => (await c.get(Direct, {})).open({ scope, peer: bob.person }, c));
		const group = await run(ann, async (c) =>
			(await c.get(Groups, {})).open({ scope, peers: [bob.person, pat.person] }, c),
		);
		const locate = async (c: Root, workspace: WorkspaceId) => {
			const list = await c.get(ThingsList, { workspace, kind: Log.name, from: "here" });
			return idOf(Log, (await until(list.list, (l) => !!l.rows.length, within("log", c))).rows[0]!)!;
		};
		const post = { kind: "post", id: 1 } as const,
			reply = { kind: "reply", id: 1 } as const;
		const name = "notes.txt";
		const data = Uint8Array.from({ length: attachmentLimit }, (_, i) => i % 251);
		const send = {
			request: "original",
			text: "Read this",
			upload: { name: "C:\\private/Ann/\u202enotes.txt", data },
		};
		const answer = {
			root: 1,
			request: "answer",
			text: "Updated",
			upload: { name: "reply.txt", data: Uint8Array.of(98, 0, 99) },
		};
		const groupThing = await run(ann, (c) => locate(c, group));
		for (const workspace of [scope, pair, group]) {
			const thing = await run(ann, (c) => locate(c, workspace));
			const log = (c: Root) => c.get(Log.contract, { workspace, thing });
			await run(ann, async (c) => {
				const writer = withTicks(await log(c), "write")!;
				const resend = async (upload: Upload = send.upload) => writer.send({ ...send, upload }, c);
				assert.equal(await resend(), 1);
				assert.equal(await resend({ name, data }), 1);
				const changed = data.slice();
				changed[changed.length - 1] = 255;
				for (const upload of [
					{ name, data: changed },
					{ name: "other.txt", data },
				])
					await assert.rejects(resend(upload));
				await assert.rejects(writer.send({ ...send, upload: undefined }, c));
				assert.equal(await writer.reply(answer, c), 1);
				await assert.rejects(writer.reply({ ...answer, upload: { name, data: data.slice(0, 3) } }, c));
				const rows = await until(writer.latest, (r) => !!r[0]?.replies, within("file post", c));
				const recent = await until(writer.recent, (r) => !!r.length, within("file reply", c));
				assert.equal(rows.length, 1);
				assert.equal(recent.length, 1);
				assert.deepEqual(rows[0]!.attachment, { name, size: data.length });
				assert.deepEqual(recent[0]!.attachment, { name: "reply.txt", size: 3 });
				const live = JSON.stringify({ rows, recent });
				assert.ok(live.length < 1000);
				assert.doesNotMatch(live, /private|hash|upload|data/);
			});
			await run(bob, async (c) => {
				const reader = withTicks(await log(c), "read")!;
				assert.deepEqual(await reader.download(post, c), data);
				assert.deepEqual(await reader.download(reply, c), answer.upload.data);
				await assert.rejects(reader.download({ ...post, id: 2 }, c));
			});
			if (workspace !== scope)
				await run(admin, async (c) => {
					const outsider = withTicks(await log(c), "read")!;
					await assert.rejects(outsider.download(post, c));
					await assert.rejects(outsider.download(reply, c));
				});
		}
		const log = (c: Root) => c.get(Log.contract, { workspace: group, thing: groupThing });
		await run(ann, async (c) => {
			const writer = withTicks(await log(c), "write")!;
			await assert.rejects(
				writer.send(
					{ ...send, request: "oversize", upload: { name, data: new Uint8Array(attachmentLimit + 1) } },
					c,
				),
			);
		});
		server = await server.restart(ctx);
		await run(bob, async (c) => {
			const ref = await log(c),
				reader = withTicks(ref, "read")!;
			assert.deepEqual(await reader.download(post, c), data);
			await run(admin, async (h) =>
				(await h.get(Workspace, { workspace: group })).unsetRole!(
					{ party: { kind: "person", person: bob.person } },
					h,
				),
			);
			await until(ref.state, (s) => s.kind === "ended" || s.kind === "failed", within("revoked download", c));
			await assert.rejects(reader.download(post, c));
		});
		await run(ann, async (c) => {
			const writer = withTicks(await log(c), "write")!;
			const resend = async (upload: Upload = send.upload) => writer.send({ ...send, upload }, c);
			await writer.edit({ ...post, revision: 0, text: "Corrected" }, c);
			assert.equal(await resend(), 1);
			await assert.rejects(resend({ name: "renamed.txt", data }));
			assert.deepEqual(await writer.download(post, c), data);
			const revision = (await writer.older({ before: 9 }, c))[0]!.revision!;
			await writer.edit({ ...post, revision }, c);
			assert.equal(await resend(), 1);
			await assert.rejects(resend({ name: "replacement.txt", data }));
			await assert.rejects(writer.download(post, c));
			assert.deepEqual(await writer.download(reply, c), answer.upload.data);
			await writer.edit({ ...reply, revision: 0 }, c);
			assert.equal(await writer.reply(answer, c), 1);
			await assert.rejects(writer.download(reply, c));
		});
		server = await server.restart(ctx);
		await run(bob, async (c) => assert.rejects(log(c)));
		await run(pat, async (c) => {
			const reader = withTicks(await log(c), "read")!;
			await assert.rejects(reader.download(post, c));
			await assert.rejects(reader.download(reply, c));
			assert.equal((await reader.older({ before: 9 }, c))[0]!.attachment, undefined);
			assert.equal((await reader.thread({ root: 1, before: 9 }, c))[0]!.attachment, undefined);
		});
	},
);
