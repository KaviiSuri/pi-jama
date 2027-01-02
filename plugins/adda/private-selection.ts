import { arr, int, obj, PersonId, type Static } from "@earendil-works/pi-roam/v1";
import { fields } from "./contract.ts";

// The root is never implicit. Like the unread cursor, reply 0 denotes the post.
export const selectionLimit = 5;
export const PrivateSelection = obj({
	peer: PersonId,
	items: arr(obj({ reply: int({ min: 0 }), text: fields.text }), { min: 1, max: selectionLimit }),
});
export type PrivateSelection = Static<typeof PrivateSelection>;
