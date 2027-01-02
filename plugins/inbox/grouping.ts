import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";

export type Place = { workspace: string; kind: string; name: string; present: boolean };
export type Category = "waiting" | "unread" | "snoozed";
export type Entry = { key: string; category: Category; path: readonly Place[] };

// The session name is already in the row. Keep intermediate visible names,
// including task workspaces without a project, but never group by their text.
function scope(path: readonly Place[]) {
	const ancestors = path
		.slice(1, path.at(-1)?.kind === SessionWorkspace.name ? -1 : undefined)
		.filter((p) => p.present && p.name.trim());
	const project = ancestors.findLast((p) => p.kind === Project.name);
	const trail = ancestors.slice(project ? ancestors.indexOf(project) + 1 : 0);
	return { project, board: trail.at(-1)?.workspace ?? "", name: trail.map((p) => p.name).join(" / ") };
}

export function projects<T extends Entry>(entries: readonly T[]) {
	type Group = {
		id: string;
		name: string;
		waiting: number;
		unread: number;
		snoozed: number;
		boards: Map<string, { name: string; rows: T[] }>;
	};
	const groups = new Map<string, Group>();
	for (const entry of entries) {
		const { project, board, name } = scope(entry.path);
		const id = project?.workspace ?? "";
		const group: Group = groups.get(id) ?? {
			id,
			name: project?.name ?? "",
			waiting: 0,
			unread: 0,
			snoozed: 0,
			boards: new Map(),
		};
		group[entry.category]++;
		const section = group.boards.get(board) ?? { name, rows: [] };
		section.rows.push(entry);
		group.boards.set(board, section);
		groups.set(id, group);
	}
	return [...groups.values()].sort((a, b) => Number(!!b.waiting) - Number(!!a.waiting));
}
