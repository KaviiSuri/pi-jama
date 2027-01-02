import { arr, obj, PersonId, Server, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";

export const OnlinePeople = arr(obj({ person: PersonId, name: str() }));
// A page counts only while showing a channel. Never keep a navigation-cache
// hold alive after the person switches away.
export const ChannelPresence = adda.remote(
	"presence",
	{
		version: 1,
		params: { workspace: WorkspaceId },
		hostAddress: () => Server(),
		admission: obj({}),
		state: { people: OnlinePeople },
	},
	{ linger: false },
);
