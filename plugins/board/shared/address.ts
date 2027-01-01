import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

// Persisted assignment and mailbox keys. Old session-only keys always mean main.
// Never give a qualified key to a Pi workspace or session API.
export function address(session: SessionId, conversation?: ConversationKey): SessionId {
	return conversation ? (`${session}~${conversation}` as SessionId) : session;
}
export function endpoint(key: SessionId) {
	const [session, conversation] = key.split("~");
	return { session: session as SessionId, conversation: conversation as ConversationKey | undefined };
}
