import { type RequestView, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";

export function destination(row: RequestView) {
	if (!row.conversation || row.outcome || !row.available) return;
	const { session, key } = row.conversation;
	return { session, conversation: key as ConversationKey };
}

// A native mention reads the skill where the asking agent works, even when
// the skill is hidden from the model's own list. Never submit a request answer.
export function clarification(description: string) {
	const name = "wait-what";
	const parts: SendPart[] = [
		{ kind: "mention", type: "pi.prompt.skill" as MentionTypeName, subject: { name }, label: name },
		` Re-explain this Inbox request here: ${JSON.stringify(description)}. Keep the request open. This is not an answer or approval.`,
	];
	return { parts, whenBusy: "followUp" as const, requestId: uuidv7() };
}
