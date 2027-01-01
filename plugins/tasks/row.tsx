// A task in the sidebar: a quiet icon that turns into a tick once everything is done, and how far it is.
import { TaskAltIcon, useMessages, ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useBoardOf, useLine } from "./board.ts";
import { chatOf, countsOf, isOver, sessionsOf, subtasksOf } from "./facts.ts";
import { messages } from "./messages.ts";
import { SessionRows } from "./rail.tsx";
import styles from "./tasks.module.css";
import { useWaiting } from "./waiting.tsx";

function useNow(row: RailRow) {
	const board = useBoardOf(row.workspace);
	const hold = useLine(row.workspace, board);
	return hold.kind === "ready" ? hold.held.data : undefined;
}

export function TaskIcon({ row }: { readonly row: RailRow }) {
	const now = useNow(row);
	return now !== undefined && isOver(countsOf(subtasksOf(now))) ? <TaskAltIcon /> : <ViewAgendaIcon />;
}

export function TaskLine({ row }: { readonly row: RailRow }) {
	const { t } = useMessages(messages);
	const now = useNow(row);
	const yours = useWaiting(now === undefined ? [] : sessionsOf(now)).length;
	if (now === undefined) return null;
	const { done, all } = countsOf(subtasksOf(now));
	const progress =
		all === 0 && yours === 0 ? null : (
			<span className={styles.line} title={t("done", done, all)}>
				{yours > 0 ? <b data-yours="">{t("needsYou", yours)}</b> : null}
				{all === 0 ? null : (
					<span>
						{done}/{all}
					</span>
				)}
			</span>
		);
	const lead = now.orchestrator.session ?? chatOf(now);
	return lead ? (
		<SessionRows row={row} lead={lead}>
			{progress}
		</SessionRows>
	) : (
		progress
	);
}
