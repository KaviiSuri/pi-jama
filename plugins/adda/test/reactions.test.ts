import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	NO_KIND,
	type PiRoamPrincipal,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, type PagePerson, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Channel, Log } from "../contract.ts";

type Root = Ctx<PiRoamPrincipal>;
it("two clients react independently to post and reply #1; revocation ends access", { timeout: 20000 }, async (t) => {
	let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, context);
	t.after(() => server.close(context));
	const host = await owner(server, context);
	const run = async <T>(who: PagePerson, fn: (ctx: Root) => Promise<T>) =>
		(await server.client(who, context)).root(fn, context);
	const pi = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), context);
	const workspace = await run(
		host,
		async (c) =>
			(
				await (
					await c.get(Workspace, { workspace: pi })
				).makeWorkspace!({ kind: Channel.name, name: "general", input: {} }, c)
			).workspace,
	);
	const peer = await person(server, { name: "Ann", in: [workspace], role: "participant" }, context);
	const outsider = await person(server, { name: "Pat" }, context);
	const thing = await run(host, async (c) => {
		const list = await c.get(ThingsList, { workspace, kind: NO_KIND, from: "here" });
		const { rows } = await until(list.list, (l) => l.rows.length > 0, within("messages", c));
		assert.deepEqual(
			rows.map((r) => r.kind),
			[Log.name],
		);
		assert.equal(rows[0]!.fixed, true);
		return idOf(Log, rows[0]!)!;
	});
	const log = async (c: Root) => c.get(Log.contract, { workspace, thing });
	const denied = async (who: PagePerson) =>
		run(who, async (c) => {
			await assert.rejects(log(c));
		});
	await denied(outsider);
	const post = { kind: "post", id: 1 } as const;
	const reply = { kind: "reply", id: 1 } as const;
	const like = { ...post, emoji: "👍", active: true } as const;
	const cheer = { ...reply, emoji: "🎉", active: true } as const;
	const query = { targets: [post, reply] };
	await run(host, async (c) => {
		const a = withTicks(await log(c), "write")!;
		await assert.rejects(a.react(like, c));
		await a.send({ text: "Hello", request: "a" }, c);
		await assert.rejects(a.react(cheer, c));
		await a.reply({ root: 1, text: "Hello back", request: "b" }, c);
		await run(peer, async (p) => {
			const b = withTicks(await log(p), "write")!;
			await Promise.all([a.react(like, c), b.react(like, p), b.react(like, p)]);
			await until(a.reactionChange, (r) => r[0]?.version === 2, within("both likes", c));
			assert.deepEqual(await a.reactions(query, c), [{ ...like, count: 2 }]);
			await a.react(cheer, c);
			await until(b.reactionChange, (r) => r[0]?.version === 3, within("separate reply", p));
			assert.deepEqual(await b.reactions(query, p), [
				{ ...like, count: 2 },
				{ ...cheer, count: 1, active: false },
			]);
		});
	});
	server = await server.restart(context);
	const viewer = await person(server, { name: "Lee", in: [workspace], role: "viewer" }, context);
	await run(viewer, async (c) => {
		const ref = await log(c);
		assert.equal(ref.react, undefined);
		const reader = withTicks(ref, "read")!;
		assert.deepEqual(await reader.reactions(query, c), [
			{ ...like, count: 2, active: false },
			{ ...cheer, count: 1, active: false },
		]);
	});
	await run(peer, async (p) => {
		const ref = await log(p);
		const b = withTicks(ref, "write")!;
		await b.react(like, p);
		const remove = { ...like, active: false };
		await Promise.all([b.react(remove, p), b.react(remove, p)]);
		await until(b.reactionChange, (r) => r[0]?.version === 4, within("single removal", p));
		assert.deepEqual(await b.reactions(query, p), [
			{ ...remove, count: 1 },
			{ ...cheer, count: 1, active: false },
		]);
		await run(host, async (c) => {
			const a = withTicks(await log(c), "write")!;
			await a.react(remove, c);
			assert.deepEqual(await a.reactions(query, c), [{ ...cheer, count: 1 }]);
			await (await c.get(Workspace, { workspace })).unsetRole!(
				{ party: { kind: "person", person: peer.person } },
				c,
			);
		});
		await until(
			ref.state,
			(s) => s.kind === "ended" || (s.kind === "failed" && s.cause.kind === "denied"),
			within("revoked", p),
		);
		await assert.rejects(b.reactions(query, p));
		await assert.rejects(b.react(cheer, p));
	});
	await denied(peer);
});
