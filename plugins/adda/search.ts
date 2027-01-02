import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nullable,
	obj,
	Server,
	type Static,
	str,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";

const mark = nullable(str({ max: 2048 }));
const cursor = { posts: mark, replies: mark };
// Empty starts a stream, null ends it. Bookmarks stay scoped to the caller's admitted log.
export const firstPage = { posts: "", replies: "" };
export const Hit = obj({ root: int(), reply: int(), at: EpochMs, name: str(), bot: bool(), excerpt: str() });
export type Hit = Static<typeof Hit>;
const Results = obj({ ...cursor, hits: arr(Hit) });
export type Results = Static<typeof Results>;
export const Find = adda.remote("find", {
	version: 2,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({ thing: ThingId }),
	state: { revision: int() },
	methods: { search: method(obj({ ...cursor, text: str({ min: 1, max: 100 }) }), Results) },
});
