import {
	arr,
	EpochMs,
	editor,
	int,
	method,
	obj,
	PersonId,
	participant,
	plugin,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
export const adda = plugin("kavii.adda");
export const app = adda.app("app");
export const messages = adda.messages({
	en: {
		app: "Adda",
		space: "Adda space",
		channel: "Channel",
		chat: "Messages",
		read: "Read messages",
		send: "Send messages",
	},
});
export const Space = adda.workspace("space", { leaf: false, make: { atLeast: editor }, input: obj({}) });
export const Channel = adda.workspace("channel", { leaf: true, make: { atLeast: editor }, input: obj({}) });
export const fields = { id: int(), person: PersonId, name: str(), text: str({ min: 1, max: 4000 }), at: EpochMs };
export const Post = obj(fields);
export type Post = Static<typeof Post>;
export const request = str({ min: 1, max: 100 });
export const pageSize = 50;
export const Log = adda.thing("messages", {
	version: 1,
	state: { latest: arr(Post) },
	methods: {
		send: method(obj({ text: fields.text, request }), int()),
		older: method(obj({ before: int() }), arr(Post)),
	},
	ticks: {
		read: { label: messages.message("read"), gives: ["latest", "older"], atLeast: viewer },
		write: { label: messages.message("send"), gives: ["read", "send"], atLeast: participant },
	},
});
