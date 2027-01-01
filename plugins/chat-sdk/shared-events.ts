// Offline transport boundary. The account and channel metadata come from the
// connection, never from display names or user-authored message text.
export type Account = { workspace: string; account: string; community: string; bot: string };
export type SharedMessage = {
	thread: string;
	id: string;
	speaker: string;
	text: string;
	mentioned: boolean;
};
function valid(...ids: string[]) {
	return ids.every((id) => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id));
}
function threadKey(platform: "slack" | "discord", a: Account, channel: string, root: string) {
	return JSON.stringify([platform, a.workspace, a.account, a.community, a.bot, channel, root]);
}

type SlackEnvelope = {
	type: string;
	payload: {
		team_id: string;
		event: {
			type: string;
			channel: string;
			channel_type?: string;
			user: string;
			text: string;
			ts: string;
			thread_ts?: string;
			bot_id?: string;
			subtype?: string;
		};
	};
};
const timestamp = (value: string) => typeof value === "string" && /^\d+\.\d{6}$/.test(value);
export function slack(a: Account, envelope: SlackEnvelope): SharedMessage | undefined {
	if (envelope.type !== "events_api" || envelope.payload?.team_id !== a.community) return;
	const e = envelope.payload.event;
	if (
		!e ||
		!["message", "app_mention"].includes(e.type) ||
		e.subtype !== undefined ||
		e.bot_id !== undefined ||
		e.user === a.bot
	)
		return;
	// Exclude obvious DMs. Channel IDs do not prove audience visibility.
	if (
		!valid(a.workspace, a.account, a.community, a.bot, e.channel, e.user) ||
		!e.channel.startsWith("C") ||
		(e.channel_type !== "channel" && !(e.type === "app_mention" && e.channel_type === undefined))
	)
		return;
	const root = e.thread_ts ?? e.ts;
	if (!timestamp(root) || !timestamp(e.ts) || typeof e.text !== "string" || !e.text.trim()) return;
	return {
		thread: threadKey("slack", a, e.channel, root),
		id: e.ts,
		speaker: e.user,
		text: e.text,
		mentioned: e.type === "app_mention" || e.text.includes(`<@${a.bot}>`),
	};
}

type DiscordChannel = { guild_id: string; id: string; type: number; parent_id?: string };
type DiscordDispatch = {
	op: number;
	t: string;
	d: {
		guild_id: string;
		channel_id: string;
		id: string;
		type: number;
		content: string;
		author: { id: string; bot?: boolean; system?: boolean };
		mentions: { id: string }[];
		webhook_id?: string;
	};
};
export function discord(a: Account, channel: DiscordChannel, event: DiscordDispatch): SharedMessage | undefined {
	const m = event.d;
	if (
		event.op !== 0 ||
		event.t !== "MESSAGE_CREATE" ||
		!m ||
		m.guild_id !== a.community ||
		channel.guild_id !== a.community ||
		channel.id !== m.channel_id
	)
		return;
	if (
		![0, 19].includes(m.type) ||
		m.webhook_id !== undefined ||
		!m.author ||
		m.author.bot ||
		m.author.system ||
		m.author.id === a.bot ||
		typeof m.content !== "string" ||
		!m.content.trim() ||
		!Array.isArray(m.mentions)
	)
		return;
	// Public threads started on a message have that message's snowflake.
	// A parent-channel reply is NOT a thread follow-up.
	const parent = channel.type === 0 ? channel.id : channel.type === 11 ? channel.parent_id : undefined;
	if (!parent || !valid(a.workspace, a.account, a.community, a.bot, parent, channel.id, m.id, m.author.id)) return;
	return {
		thread: threadKey("discord", a, parent, channel.type === 0 ? m.id : channel.id),
		id: m.id,
		speaker: m.author.id,
		text: m.content,
		mentioned: m.mentions.some((user) => user?.id === a.bot),
	};
}
