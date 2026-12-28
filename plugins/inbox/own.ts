// Between the plugin's own hosts: a session's worker says what it asked, the server says what was answered.
import { method, obj, type RequestId, Server, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { inboxPlugin } from "./plugin.ts";

const Request = str<RequestId>({ min: 1, max: 200 });

/** On the server, for a session's worker: this request's answer is to come back to it. */
export const AskDesk = inboxPlugin.remote("ask-desk", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { follow: method(obj({ request: Request, question: str({ max: 400 }) })) },
});

/** In a session, for the server: puts words in front of its agent; the same `id` once. */
export const Voice = inboxPlugin.remote("voice", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { say: method(obj({ author: InputAuthor, text: str(), id: str() })) },
});
