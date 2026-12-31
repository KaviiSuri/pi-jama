import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";

type Place = { present: boolean; name: string; kind: string };

// Locate includes Pi itself and the leaf. Inert ancestors can have names too.
// Without a conversation link, only use a session-scoped request's own path
// when its leaf agrees with the visible asker. Never search for a name globally.
export function agentPrefix(path: readonly Place[], legacyAsker?: string) {
	const leaf = path.at(-1);
	if (!leaf?.present || leaf.kind !== SessionWorkspace.name) return "";
	if (legacyAsker !== undefined && legacyAsker !== `${leaf.name}'s agent`) return "";
	const names = path
		.slice(1, -1)
		.filter((row) => row.present && row.name.trim())
		.map((row) => row.name);
	return names.length ? `${names.join(" / ")} / ` : "";
}
