import type { Message } from "@earendil-works/pi-ai";

/** Keep skill paths available on demand. Preserve mandatory and safety-related descriptions. */
export function skillsIndex(section: string): string {
	if (!section.includes("<available_skills>")) return section;
	return section.replace(
		/<skill>\s*<name>([^<]+)<\/name>\s*<description>([^<]*)<\/description>\s*<location>([^<]+)<\/location>\s*<\/skill>/g,
		(full: string, name: string, description: string, path: string) => {
			if (/^(bb-.*|herdr|paseo|wtab|diagnosing-bugs)$/.test(name)) return "";
			if (/must|only when|always|never|security|safety/i.test(description)) return full;
			return `${name}: ${path}`;
		},
	);
}

/** Drop tool-only planning rounds in the model request, never in the transcript. Keep mixed replies and their results. */
export function workMessages(messages: readonly Message[]): Message[] {
	const assignment = messages.findIndex((m) => {
		if (m.role !== "user" || !Array.isArray(m.content)) return false;
		const [sender, ...parts] = m.content;
		return (
			sender?.type === "text" &&
			sender.text.startsWith('<sender kind="plugin" plugin="kavii.board"') &&
			parts.some((p) => p.type === "text" && p.text.startsWith("You are the agent for this subtask."))
		);
	});
	const dropped = new Set<string>();
	for (let i = 0; i < assignment; i++) {
		const m = messages[i];
		if (m?.role !== "assistant" || m.content.some((p) => p.type === "text" && p.text.trim())) continue;
		for (const part of m.content) if (part.type === "toolCall") dropped.add(part.id);
	}
	return messages
		.filter((m, i) => {
			if (i >= assignment) return true;
			if (m.role === "toolResult") return !dropped.has(m.toolCallId);
			return m.role !== "assistant" || !m.content.some((p) => p.type === "toolCall" && dropped.has(p.id));
		})
		.map((m) =>
			m.role === "system" && m.sections?.skills
				? { ...m, sections: { ...m.sections, skills: skillsIndex(m.sections.skills) } }
				: m,
		);
}
