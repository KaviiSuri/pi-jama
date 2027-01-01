import {
	bool,
	int,
	method,
	nullable,
	obj,
	PersonId,
	type RequestId,
	Session,
	SessionId,
	type Static,
	str,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chatPlugin } from "./plugin.ts";
export const Link = obj({
	request: str<RequestId>(),
	conversation: ConversationKey,
	dm: int(),
	thing: ThingId,
	user: str(),
	person: PersonId,
});
export type Link = Static<typeof Link>;
export const Trace = chatPlugin.remote("question-trace", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		verify: method(Link, nullable(str())),
		result: method(Link, obj({ pending: bool(), text: str() })),
	},
});
