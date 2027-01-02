import { int, method, obj, opt, type Static, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { adda, fields, request } from "./contract.ts";

import { PrivateSelection } from "./private-selection.ts";

// Local server adapters only. The sponsoring person is retained for audit/retry,
// never presented as the author. The adapter checks the grant and roles.
export const discussion = { thing: ThingId, root: int({ min: 1 }) };
export const PrivateTarget = obj({
	...discussion,
	workspace: WorkspaceId,
	person: fields.person,
	selection: PrivateSelection,
});
export type PrivateTarget = Static<typeof PrivateTarget>;
export const ExternalReplies = adda.local("external-replies", {
	version: 2,
	params: {},
	members: {
		verify: method(PrivateTarget),
		root: method(obj(discussion), fields.text),
		publish: method(
			obj({
				...discussion,
				workspace: WorkspaceId,
				request,
				selection: opt(PrivateSelection),
				bot: WorkspaceId,
				person: fields.person,
				name: fields.name,
				text: fields.text,
			}),
			int(),
		),
	},
});
