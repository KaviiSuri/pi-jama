import { arr, int, obj, opt, PersonId, type Static } from "@earendil-works/pi-roam/v1";
import { fields } from "./contract.ts";
import { revision } from "./edit.ts";

// The root is never implicit. Like the unread cursor, reply 0 denotes the post.
export const selectionLimit = 5;
export const PrivateSelection = obj({
	peer: PersonId,
	revision: opt(revision),
	items: arr(obj({ reply: int({ min: 0 }), text: fields.text, revision: opt(revision) }), {
		min: 1,
		max: selectionLimit,
	}),
});
export type PrivateSelection = Static<typeof PrivateSelection>;
