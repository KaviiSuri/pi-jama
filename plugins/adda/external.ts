import { int, method, obj, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { adda, fields, request } from "./contract.ts";

// Local server adapters only. The sponsoring person is retained for audit/retry,
// never presented as the author. The adapter checks the grant and roles.
export const discussion = { thing: ThingId, root: int({ min: 1 }) };
export const ExternalReplies = adda.local("external-replies", {
	version: 1,
	params: {},
	members: {
		root: method(obj(discussion), fields.text),
		publish: method(
			obj({
				...discussion,
				workspace: WorkspaceId,
				request,
				bot: WorkspaceId,
				person: fields.person,
				name: fields.name,
				text: fields.text,
			}),
			int(),
		),
	},
});
