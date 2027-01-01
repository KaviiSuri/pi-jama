// The plugin's own contract between its server and its part in a card's session: put words and pictures in front of the
// agent, and say what the agent asked. Only the server holds it.

import {
	arr,
	bool,
	method,
	nullable,
	obj,
	opt,
	type RequestId,
	Session,
	SessionId,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { InputAuthor, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { BoardId } from "./contract.ts";
import { boardPlugin } from "./plugin.ts";
import { endpoint } from "./shared/address.ts";

/** A picture to put in a message: its file on the board. */
export const Picture = obj({ id: str(), name: str(), mime: str() });

export const CardAgent = boardPlugin.remote("card-agent", {
	version: 2,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session: endpoint(session).session }),
	admission: obj({}),
	methods: {
		spawn: method(obj({ key: str(), name: str(), location: opt(Location), model: opt(ModelChoice) }), SessionId),
		freeze: method(obj({}), nullable(obj({ history: str(), last: str() }))),
		retire: method(obj({})),
		/** Places a message by `author`; one with the same `requestId` is placed once. */
		say: method(obj({ board: BoardId, author: InputAuthor, text: str(), pictures: arr(Picture), requestId: str() })),
		/** Whether this session's agent has a question of its own open: the board's requests don't count. */
		asking: method(obj({}), bool()),
		/** Raises a request of the board in this session; the same `key` raises it once. Answers its id. */
		raise: method(obj({ type: str(), input: unknown(), key: str() }), str<RequestId>()),
		/** Takes back the questions its agent asked people, answered another way. */
		dropQuestions: method(obj({})),
		/** The name the auto-title plugin gave this session, if it did. */
		titled: method(obj({}), str()),
		withdraw: method(obj({ request: str<RequestId>() })),
	},
});
