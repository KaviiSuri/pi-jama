import {
	admin,
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	Server,
	str,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chatPlugin } from "./plugin.ts";
export const messages = chatPlugin.messages({ en: { title: "Telegram" } });
export const Connection = chatPlugin.thing("telegram", {
	version: 1,
	input: obj({}),
	ticks: { view: { label: messages.message("title"), for: "people", here: true, atLeast: admin, gives: [] } },
});
const statusFields = {
	thing: ThingId,
	bot: str(),
	user: str(),
	code: str(),
	expires: int(),
	mode: oneOf("pair", "approve", "active", "paused", "error"),
	version: int(),
};
export const Status = obj(statusFields);
export const Manage = chatPlugin.remote("manage", {
	version: 1,
	params: { workspace: WorkspaceId },
	admission: obj({}),
	hostAddress: () => Server(),
	state: { connections: arr(obj({ ...statusFields, relay: bool() })) },
	methods: {
		connect: method(obj({ token: str({ max: 256 }) })),
		change: method(
			obj({
				thing: ThingId,
				version: int(),
				action: oneOf("approve", "pause", "retry", "disconnect", "reset", "enableInbox", "disableInbox"),
			}),
		),
	},
});
