import { arr, method, obj, PersonId, Server, str, WorkspaceId, whileFollowed } from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";

export const Contact = obj({ person: PersonId, name: str() });
// No public make: only the checked pair opener can create this workspace.
export const DM = adda.workspace("dm", {
	leaf: true,
	showsThings: false,
	input: obj({ first: Contact, second: Contact }),
});
export const Direct = adda.remote("direct", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { rooms: whileFollowed(arr(obj({ workspace: WorkspaceId, peer: PersonId, name: str() }))) },
	methods: { open: method(obj({ scope: WorkspaceId, peer: PersonId }), WorkspaceId) },
});
