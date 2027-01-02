import { int, method, obj, opt, type Static, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Continuation } from "./continuation.ts";
import { adda, fields, request } from "./contract.ts";
import { revision } from "./edit.ts";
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
export const Replay = obj({ ...discussion, bot: WorkspaceId, continuation: Continuation });
export type Replay = Static<typeof Replay>;
export const Source = obj({ bot: WorkspaceId, position: int(), latest: int() });
export const Receipt = obj({ ...discussion, person: fields.person, bot: WorkspaceId, request });
export const ExternalReplies = adda.local("external-replies", {
	version: 5,
	params: {},
	members: {
		receipt: method(Receipt, int()),
		source: method(Replay, Source),
		verify: method(PrivateTarget),
		root: method(obj({ ...discussion, revision: opt(revision) }), fields.text),
		publish: method(
			obj({
				...discussion,
				workspace: WorkspaceId,
				request,
				revision: opt(revision),
				selection: opt(PrivateSelection),
				continuation: opt(Continuation),
				bot: WorkspaceId,
				person: fields.person,
				name: fields.name,
				text: fields.text,
			}),
			int(),
		),
	},
});
