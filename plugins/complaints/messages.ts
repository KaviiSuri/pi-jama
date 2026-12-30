import { complaintsPlugin } from "./plugin.ts";

export const messages = complaintsPlugin.messages({
	en: {
		complaints: "Complaints",
		count: (count: number) => `${count} open`,
		intro: "What in this setup got agents stuck or confused them. What most chats ran into comes first.",
		none: "No complaints.",
		noneFixed: "Nothing was marked as fixed yet.",
		open: "Open",
		fixed: "Fixed",
		fix: "Mark as fixed",
		reopen: "Reopen",
		times: (times: number, chats: number) =>
			`${times === 1 ? "Once" : `${times} times`}${chats > 1 ? ` in ${chats} chats` : ""}`,
		blocked: "Blocked",
		detour: "Detour",
		annoyance: "Annoyance",
		cameBack: "Came back after it was marked as fixed",
		idea: (idea: string) => `Idea: ${idea}`,
		earlier: (count: number) => (count === 1 ? "1 earlier" : `${count} earlier`),
		untitled: "Untitled chat",
		toolsTitle: "Complaint box",
		toolsNote: "Agents everywhere can submit complaints. This box also lets agents here read and resolve them.",
		toolsHidden: "Without a box, agents can still submit complaints but cannot read or resolve them.",
		toolComplain: "Complain",
		toolList: "Read the complaints",
		toolFix: "Mark as fixed",
	},
});
