import { inboxPlugin } from "./plugin.ts";

export const messages = inboxPlugin.messages({
	en: {
		inbox: "Inbox",
		read: "Mark read",
		markUnread: "Mark unread",
		snooze: "Snooze 1h",
		wake: "Unsnooze",
		allRead: "Mark all read",
		failures: "Needs you · Failed",
		unread: "Unread",
		snoozed: "Snoozed",
		inboxCount: (count: number) => `Inbox, ${count} waiting`,
		question: "Question",
		recommended: (option: string, because: string) => `Recommended: ${option}${because === "" ? "" : `. ${because}`}`,
		other: "Something else…",
		answer: "Your answer",
		send: "Send",
		more: "More",
		failed: "That didn't go through. Try again.",
		toolsTitle: "Asking people",
		toolsNote: "Agents ask one short question with buttons.",
		toolsHidden: "Disabled here: agents here and below can't ask this way.",
		toolAsk: "Ask a question",
	},
});
