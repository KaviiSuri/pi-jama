import { arr, method, obj, PersonId, Server, str, WorkspaceId, whileFollowed } from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";
import { Contact } from "./dm.ts";

export const groupLimit = 8;
export const Participants = arr(Contact, { min: 3, max: groupLimit });
// No public make, mutable roster or migration from a pair.
export const GroupDM = adda.workspace("group-dm", {
	leaf: true,
	showsThings: false,
	input: obj({ scope: WorkspaceId, members: Participants }),
});
export const Groups = adda.remote("groups", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { rooms: whileFollowed(arr(obj({ workspace: WorkspaceId, name: str() }))) },
	methods: {
		open: method(obj({ scope: WorkspaceId, peers: arr(PersonId, { min: 2, max: groupLimit - 1 }) }), WorkspaceId),
	},
});
