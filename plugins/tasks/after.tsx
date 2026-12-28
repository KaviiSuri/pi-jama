// What a task still waits for: each task before it says so itself, until it is done.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { useBoardOf, useLine } from "./board.ts";
import { TaskNotes } from "./contract.ts";
import { isFinished } from "./facts.ts";
import { messages } from "./messages.ts";

/** Draws `children` with the name of `task` while it isn't done. */
export function Unfinished({ task, children }: { task: WorkspaceId; children: (name: string) => ReactNode }) {
	const place = useWorkspace(task, ["info"]);
	const line = useLine(task, useBoardOf(task));
	const notes = useHeld(TaskNotes, { task }, ["tracked"]);
	if (place.kind !== "ready" || line.kind !== "ready" || notes.kind !== "ready") return null;
	if (!place.held.data.info.present || isFinished(line.held.data, notes.held.data.tracked)) return null;
	return <>{children(place.held.data.info.name)}</>;
}

export function After({ tasks }: { tasks: readonly WorkspaceId[] }) {
	const { t } = useMessages(messages);
	return tasks.map((task) => (
		<Unfinished key={task} task={task}>
			{(name) => <small data-after="">{t("after", name)}</small>}
		</Unfinished>
	));
}
