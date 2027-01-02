import {
	arr,
	EpochMs,
	editor,
	int,
	lit,
	method,
	obj,
	opt,
	PersonId,
	participant,
	plugin,
	type Static,
	str,
	union,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { Attachment, Contents, Upload } from "./attachment.ts";
import { Origin } from "./continuation.ts";
import { Edit, modified, Patch } from "./edit.ts";
import { Mentions } from "./mention.ts";
import { Changed, SetReaction, Summary, Target, targets } from "./reaction.ts";
import { Cursor, Follow, Notice, Root, Seen } from "./unread.ts";
export const adda = plugin("kavii.adda");
export const app = adda.app("app");
export const messages = adda.messages({
	en: {
		app: "Adda",
		space: "Adda space",
		dm: "Direct message",
		group: "Group message",
		channel: "Channel",
		chat: "Messages",
		read: "Read messages",
		send: "Send messages",
	},
});
export const Space = adda.workspace("space", { leaf: false, make: { atLeast: editor }, input: obj({}) });
export const Channel = adda.workspace("channel", { leaf: true, make: { atLeast: editor }, input: obj({}) });
export const fields = { id: int(), person: PersonId, name: str(), text: str({ min: 1, max: 4000 }), at: EpochMs };
export const Post = obj({
	...fields,
	...modified,
	attachment: opt(Attachment),
	mentions: opt(Mentions),
	replies: int(),
});
const replyFields = {
	...fields,
	...modified,
	attachment: opt(Attachment),
	mentions: opt(Mentions),
	root: int(),
	position: int(),
};
const { person: _person, ...botReply } = replyFields;
export const Reply = union([obj(replyFields), obj({ ...botReply, bot: lit(true), origin: opt(Origin) })]);
export type Reply = Static<typeof Reply>;
export type Post = Static<typeof Post>;
export const request = str({ min: 1, max: 100 });
export const pageSize = 50;
export const Log = adda.thing("messages", {
	version: 3,
	state: {
		cursor: arr(Cursor),
		following: whileFollowed(arr(Root)),
		unread: arr(Notice),
		latest: arr(Post),
		recent: arr(Reply),
		reactionChange: arr(Changed),
		edits: whileFollowed(arr(Changed)),
	},
	methods: {
		download: method(Target, Contents),
		edit: method(Edit),
		patches: method(obj({ targets }), arr(Patch)),
		follow: method(Follow),
		seen: method(obj({ items: Seen })),
		react: method(SetReaction),
		reactions: method(obj({ targets }), arr(Summary)),
		send: method(obj({ text: fields.text, mentions: opt(Mentions), upload: opt(Upload), request }), int()),
		reply: method(
			obj({ root: int(), text: fields.text, mentions: opt(Mentions), upload: opt(Upload), request }),
			int(),
		),
		thread: method(obj({ root: int(), before: int() }), arr(Reply)),
		older: method(obj({ before: int() }), arr(Post)),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			gives: [
				"cursor",
				"following",
				"unread",
				"follow",
				"seen",
				"latest",
				"older",
				"download",
				"recent",
				"thread",
				"reactionChange",
				"edits",
				"patches",
				"reactions",
			],
			atLeast: viewer,
		},
		write: {
			label: messages.message("send"),
			gives: ["read", "send", "reply", "react", "edit"],
			atLeast: participant,
		},
	},
});
