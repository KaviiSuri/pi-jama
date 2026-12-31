import { chatPullsPlugin } from "./plugin.ts";

export const messages = chatPullsPlugin.messages({
	en: {
		inspect: "Inspect pull request",
		inTask:
			"This chat belongs to a task. Its pull request, checks and review are on the task's page and in the Inbox.",
	},
});
