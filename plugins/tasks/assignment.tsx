import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useAction, useHeld, useLinks, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { Card } from "../board/contract.ts";
import { Task, TaskNotes } from "./contract.ts";

/** A ticket can use an existing agent without touching its checkout or starting a run. */
export function Assignment({ workspace, card }: { workspace: WorkspaceId; card: Card }) {
	const links = useLinks();
	const noted = useHeld(TaskNotes, { task: workspace }, ["tracked"]);
	const notes = noted.kind === "ready" ? noted.held : undefined;
	const starting = useAction(notes);
	const task = useWorkspace(workspace, ["info"]);
	const project = useWorkspace(task.kind === "ready" ? (task.held.data.info.parent ?? undefined) : undefined, [
		"children",
	]);
	const chats =
		project.kind === "ready"
			? project.held.data.children.rows.filter(
					(c) => c.kind === SessionWorkspace.name && c.presence.kind === "present",
				)
			: [];
	if (!notes || notes.data.tracked.closed || task.kind !== "ready" || task.held.data.info.kind !== Task.name)
		return null;
	return (
		<>
			<ErrorLine text={starting.error} />
			<select
				aria-label={`Assign ${card.title}`}
				value=""
				disabled={starting.pending}
				onChange={(event) => {
					const choice = event.currentTarget.value;
					if (!choice) return;
					const existing = choice === "new" || choice === "shared" ? undefined : (choice as SessionId);
					void starting
						.run((ctx) =>
							notes.plain.assign({ subtask: card.number, existing, shared: choice === "shared" }, ctx),
						)
						.then((result) => {
							if (result.kind === "done" && !existing)
								links.open({ kind: "workspace", workspace: result.value });
						});
				}}
			>
				<option value="">Assign…</option>
				<option value="new">Start in new worktree</option>
				<option value="shared">Start in project folder</option>
				{chats.length > 0 && (
					<optgroup label="Assign without starting">
						{chats.map((c) => (
							<option value={c.workspace} key={c.workspace}>
								{c.name}
							</option>
						))}
					</optgroup>
				)}
			</select>
		</>
	);
}
