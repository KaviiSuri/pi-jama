import { int, obj, Server, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";
import { OnlinePeople } from "./presence.ts";

// Zero is the channel composer. A positive root is a thread in that channel.
const scope = {
	version: 1,
	params: { workspace: WorkspaceId, root: int({ min: 0 }) },
	hostAddress: () => Server(),
	admission: obj({}),
} as const;
// Holding this empty contract *is* the signal. No message, draft or client-supplied author.
export const Typing = adda.remote("typing", scope, { linger: false });
export const Typists = adda.remote("typists", { ...scope, state: { people: OnlinePeople } }, { linger: false });
