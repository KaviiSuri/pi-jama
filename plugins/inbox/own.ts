// Between the plugin's own hosts: a session's worker says what it asked, the server says what was answered.
import {
	arr,
	method,
	nullable,
	obj,
	opt,
	type RequestId,
	Server,
	Session,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { inboxPlugin } from "./plugin.ts";

const Request = str<RequestId>({ min: 1, max: 200 });

// Captured by the tool, never supplied by the model. Kept only while the question is pending.
export const Origin = obj({ session: SessionId, conversation: ConversationKey, source: opt(InputAuthor) });
export const QuestionOrigin = inboxPlugin.local("question-origin", {
	version: 1,
	params: {},
	members: {
		list: method(obj({ session: SessionId }), arr(Request)),
		read: method(obj({ request: Request }), nullable(Origin)),
	},
});

/** On the server, for a session's worker: this request's answer is to come back to it. */
export const AskDesk = inboxPlugin.remote("ask-desk", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		follow: method(
			obj({
				request: Request,
				question: str({ max: 400 }),
				conversation: ConversationKey,
				source: opt(InputAuthor),
			}),
		),
	},
});

/** In a session, for the server: puts words in front of its agent; the same `id` once. */
export const Voice = inboxPlugin.remote("voice", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { say: method(obj({ conversation: opt(ConversationKey), author: InputAuthor, text: str(), id: str() })) },
});

export const Explanation = inboxPlugin.remote("explanation", {
	version: 1,
	params: { request: Request },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { revision: str() },
	methods: { access: method(obj({ token: opt(str({ min: 36, max: 36 })) }), obj({ text: str() })) },
});
export const ExplanationFields = { token: str({ min: 1, max: 100 }), text: str({ min: 1, max: 1600 }) };
export const PublishExplanation = inboxPlugin.remote("publish-explanation", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { publish: method(obj({ ...ExplanationFields, conversation: ConversationKey })) },
});
