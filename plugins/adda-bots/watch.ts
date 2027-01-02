import { arr, int, method, obj, PersonId, Server, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Continuation } from "../adda/continuation.ts";
import { discussion } from "../adda/external.ts";
import { bridge } from "./contract.ts";

// A private owner bookmark. No messages or permission are stored here.
export const location = { ...discussion, channel: WorkspaceId, bot: WorkspaceId };
export const watchKey = { ...location, person: PersonId };
export const cursor = { generation: str(), after: int() };
export const Cursor = obj(cursor);
export type Cursor = Static<typeof Cursor>;
export const Watch = bridge.remote("watch", {
	version: 1,
	params: location,
	hostAddress: () => Server(),
	admission: obj({}),
	state: { current: arr(Cursor) },
	methods: {
		start: method(obj({ name: str(), continuation: Continuation })),
		stop: method(obj({ generation: str() })),
	},
});
