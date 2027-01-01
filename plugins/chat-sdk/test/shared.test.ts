import assert from "node:assert/strict";
import { it } from "node:test";
import { discord, type SharedMessage, slack } from "../shared-events.ts";
import { type Checkpoint, OfflineRouter } from "../shared-router.ts";

const account = { workspace: "pi-a", account: "connection", community: "200", bot: "900" };
function socket(id: string, text: string) {
	return {
		type: "events_api",
		payload: {
			team_id: "200",
			event: {
				type: "message",
				channel_type: "channel",
				channel: "C11",
				user: "22",
				ts: `${id}.000000`,
				thread_ts: "1.000000",
				text,
			},
		},
	};
}
const parent = { guild_id: "200", id: "11", type: 0 };
const child = { ...parent, id: "1", parent_id: "11", type: 11 };
function gateway(id: string, mention = false) {
	return {
		op: 0,
		t: "MESSAGE_CREATE",
		d: {
			guild_id: "200",
			id,
			channel_id: child.id,
			type: 0,
			author: { id: "22" },
			mentions: mention ? [{ id: "900" }] : [],
			content: "hello",
		},
	};
}
it("matches Discord starters with their public threads, never parent replies or other guilds", () => {
	const start = gateway("1", true);
	start.d.channel_id = parent.id;
	const first = discord(account, parent, start)!;
	assert.ok(first.mentioned);
	const next = gateway("2");
	const reply = discord(account, child, next)!;
	assert.equal(first.thread, reply.thread);
	assert.equal(reply.mentioned, false);
	assert.notEqual(
		discord(account, parent, { ...next, d: { ...next.d, type: 19, channel_id: "11" } })?.thread,
		first.thread,
	);
	assert.notEqual(discord(account, { ...child, parent_id: "33" }, next)?.thread, first.thread);
	for (const channel of [{ ...child, type: 12 }, { ...child, type: 1 }, { ...child, guild_id: "3" }, parent])
		assert.equal(discord(account, channel, next), undefined);
	for (const patch of [
		{ guild_id: "3" },
		{ author: { id: "900" } },
		{ author: { bot: true, id: "123" } },
		{ webhook_id: "42" },
		{ type: 18 },
	])
		assert.equal(discord(account, child, { ...next, d: { ...next.d, ...patch } }), undefined);
	assert.equal(discord(account, child, { ...next, t: "MESSAGE_UPDATE" }), undefined);
});
it("rejects Slack DMs, other teams, bot posts and edits; deduplicates app_mention and message", () => {
	const envelope = socket("1", "<@900> start");
	const { thread_ts: _, ...event } = envelope.payload.event;
	const root = { ...envelope, payload: { team_id: "200", event: { ...event, type: "app_mention" } } };
	const m = slack(account, root)!;
	assert.ok(m.mentioned);
	const router = new OfflineRouter();
	assert.equal(router.receive(m)?.kind, "request");
	assert.ok(router.approve(m.thread, m.speaker));
	assert.equal(router.receive(slack(account, envelope)!), undefined);
	assert.equal(slack(account, socket("2", "reply"))?.thread, m.thread);
	for (const patch of [
		{ channel_type: "im" },
		{ channel: "D1" },
		{ user: "900" },
		{ bot_id: "1" },
		{ subtype: "message_changed" },
		{ ts: "bad" },
	])
		assert.equal(slack(account, { ...root, payload: { team_id: "200", event: { ...event, ...patch } } }), undefined);
	assert.equal(slack({ ...account, community: "other" }, root), undefined);
});
it("isolates concurrent routes across accounts, workspaces, channels, roots and platforms", async () => {
	const envelope = socket("1", "<@900> hello");
	const m = slack(account, envelope)!;
	const starts = [
		m,
		slack({ ...account, workspace: "pi-b" }, envelope)!,
		slack({ ...account, account: "other" }, envelope)!,
		discord(account, child, gateway("1", true))!,
	];
	for (const patch of [{ channel: "C2" }, { thread_ts: "0.000000" }])
		starts.push(
			slack(account, { ...envelope, payload: { team_id: "200", event: { ...envelope.payload.event, ...patch } } })!,
		);
	const router = new OfflineRouter();
	await Promise.all(
		starts.map(async (start) => {
			assert.equal(router.receive(start)?.kind, "request");
			assert.ok(router.approve(start.thread, start.speaker));
			await Promise.resolve();
			const plan = router.receive(
				{ ...start, id: "2" },
				starts.map((message) => ({ message, visibleToThread: true })),
			);
			assert.ok(plan?.kind === "route");
			assert.deepEqual(
				plan.turns.map((t) => t.id),
				[start.id, "2"],
			);
		}),
	);
	assert.equal(new Set(starts.map((s) => s.thread)).size, starts.length);
});
for (const [name, start] of [
	["Slack", slack(account, socket("1", "<@900> hello"))!],
	["Discord", discord(account, child, gateway("1", true))!],
] as const) {
	it(`${name}: gates context, reconnects without replay and invalidates plans on revocation`, () => {
		const checkpoint: Checkpoint = new Map();
		const router = new OfflineRouter(checkpoint);
		const msg = (id: string, speaker = "22", mentioned = false): SharedMessage => ({
			...start,
			id,
			speaker,
			mentioned,
			text: `from ${speaker}: ${id}`,
		});
		const { thread } = start;
		assert.equal(router.receive(msg("0")), undefined);
		assert.equal(router.approve(thread, "22"), false);
		assert.deepEqual(router.receive(start), { kind: "request", thread, speaker: "22" });
		assert.equal(router.receive(msg("2", "22", true)), undefined);
		assert.ok(router.approve(thread, "22"));
		assert.equal(router.receive(msg("3")), undefined);
		assert.equal(router.receive(msg("4", "22", true))?.kind, "route");
		assert.equal(router.receive(msg("5", "33"))?.kind, "request");
		assert.ok(router.approve(thread, "33"));
		const reconnected = new OfflineRouter(structuredClone(checkpoint));
		assert.equal(reconnected.receive(msg("0")), undefined);
		const history = [msg("4"), msg("4"), msg("5", "33"), msg("6", "44"), msg("7"), msg("8")].map((message) => ({
			message,
			visibleToThread: message.id !== "7",
		}));
		const plan = reconnected.receive(msg("8"), history);
		assert.ok(plan?.kind === "route" && reconnected.current(plan));
		assert.deepEqual(
			plan.turns.map(({ speaker, id }) => [speaker, id]),
			[
				["22", "4"],
				["33", "5"],
				["22", "8"],
			],
		);
		assert.equal(reconnected.receive(msg("8")), undefined);
		reconnected.revoke(thread, "33");
		assert.equal(reconnected.current(plan), false);
		assert.equal(reconnected.receive(msg("9")), undefined);
		const restarted = reconnected.receive(msg("10", "22", true), history);
		assert.ok(restarted?.kind === "route");
		assert.ok(restarted.turns.every((t) => t.speaker === "22"));
		assert.equal(reconnected.current(plan), false);
		assert.equal(reconnected.receive(msg("5", "33")), undefined);
		assert.equal(reconnected.receive(msg("11", "33"))?.kind, "request");
	});
}
