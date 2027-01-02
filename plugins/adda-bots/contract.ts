import {
	int,
	method,
	obj,
	opt,
	plugin,
	Server,
	Session,
	SessionId,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Continuation } from "../adda/continuation.ts";
import { discussion } from "../adda/external.ts";
import { PrivateSelection } from "../adda/private-selection.ts";
export const bridge = plugin("kavii.adda-bots");
const ticket = obj({ grant: str({ min: 1, max: 64 }) });
export const Access = bridge.remote("access", {
	version: 5,
	params: { bot: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		grant: method(
			obj({
				...discussion,
				channel: WorkspaceId,
				name: str(),
				selection: opt(PrivateSelection),
				continuation: opt(Continuation),
				watch: opt(str()),
			}),
			ticket,
		),
		invoke: method(ticket, int()),
		revoke: method(ticket),
	},
});
export const Restrict = bridge.remote("restrict", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		prepare: method(ModelChoice, ConversationKey),
	},
});
