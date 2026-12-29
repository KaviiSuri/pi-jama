// Keep the upstream data boundaries and output format. Only replace the rename rule.
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../vendor/auto-title/src/title.ts", import.meta.url);
const source = readFileSync(file, "utf8");
const upstream = "If the existing title still describes the topic, return it unchanged. Change it only for a new topic or a clearer goal.";
const rule = `Treat the existing title as a stable identifier for the conversation, not a summary of the latest message.
If previous is present, return it exactly as written unless the conversation has moved to an unrelated topic and the existing title would be misleading.
Keep the title for follow-up questions, clarifications, refinements, implementation details, changes in approach, and progress on the same task. Never reword an existing title just to improve it. When in doubt, keep it.`;

if (!source.includes(rule)) {
	if (!source.includes(upstream)) throw new Error("Auto Title prompt changed upstream. Review the rename rule before installing.");
	writeFileSync(file, source.replace(upstream, rule));
}
