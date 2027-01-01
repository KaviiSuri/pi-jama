// The board of a project or of Global, to look at: its tasks and chats by where they stand, or every subtask too. Each card puts itself
// into its column from its task's facts; the columns are those of a task's own board, and one for quiet chats.
import { Button, Heading } from "@earendil-works/elanor-react";
import { Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type ThingViewProps,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useNames,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { endpoint } from "../board/shared/address.ts";
import { After } from "./after.tsx";
import { useBoardOf, usePage } from "./board.ts";
import { type Chat, ChatCards, useChats } from "./chats.tsx";
import { type ProjectBoard, ProjectLead, Task, TaskNotes } from "./contract.ts";
import { type Column, columnOf, countsOf, sessionsOf, subtaskColumnOf, subtasksOf } from "./facts.ts";
import { messages } from "./messages.ts";
import styles from "./tasks.module.css";
import { useWaiting } from "./waiting.tsx";
import { stateWords } from "./words.ts";

const COLUMNS: readonly Column[] = ["backlog", "shaped", "running", "needs", "idle", "done", "abandoned"];
type Places = Partial<Record<Column, HTMLElement | null>>;

export function ProjectTasks({ workspace }: ThingViewProps<typeof ProjectBoard, []>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const names = useNames();
	const project = useWorkspace(workspace, ["info", "children"]);
	const leading = useHeld(ProjectLead, { project: workspace }, ["chat"]);
	const lead = leading.kind === "ready" ? leading.held : undefined;
	const action = useAction(lead);
	const [all, setAll] = useState(false);
	const [abandoned, setAbandoned] = useState(false);
	const [places, setPlaces] = useState<Places>({});
	const [refs] = useState(() =>
		COLUMNS.map((column) => (at: HTMLElement | null) => setPlaces((now) => ({ ...now, [column]: at }))),
	);
	// None before the lead is known: its own chat isn't work on the board.
	const chats: readonly Chat[] = useChats(
		project.kind === "ready" && leading.kind !== "loading" ? project.held.data.children.rows : [],
		lead?.data.chat ?? null,
	);
	if (project.kind !== "ready") return null;
	const { info } = project.held.data;
	const shown = (column: Column) =>
		column === "abandoned" ? all && abandoned : column !== "idle" || chats.some((chat) => chat.column === "idle");
	const tasks = project.held.data.children.rows.filter((row) => row.kind === Task.name);
	return (
		<div className={styles.overview} data-tasks={workspace}>
			<header className={styles.head}>
				<Heading className={styles.title} level={1} size={3}>
					{names.place(info.kind, info.name)}
				</Heading>
				{all ? (
					<Button aria-pressed={abandoned} hierarchy="tertiary" onClick={() => setAbandoned(!abandoned)}>
						{t("showAbandoned")}
					</Button>
				) : null}
				<fieldset className={styles.switch}>
					{[false, true].map((each) => (
						<Button
							aria-pressed={all === each}
							hierarchy="tertiary"
							key={String(each)}
							onClick={() => setAll(each)}
						>
							{t(each ? "everything" : "topLevel")}
						</Button>
					))}
				</fieldset>
				{lead === undefined ? null : (
					<Button
						data-project-lead=""
						disabled={action.pending}
						hierarchy="secondary"
						onClick={() =>
							void action
								.run((ctx) => lead.plain.open({}, ctx))
								.then((result) => {
									if (result.kind === "done")
										links.open({ kind: "workspace", workspace: result.value.session });
								})
						}
					>
						{t(info.kind === Pi.name ? "globalLead" : "projectLead")}
					</Button>
				)}
				<Button hierarchy="secondary" onClick={() => links.open({ kind: "workspace", workspace })}>
					{t("newChat")}
				</Button>
			</header>
			<ErrorLine text={action.error} />
			{tasks.length === 0 && chats.length === 0 ? <p>{t("noTasks")}</p> : null}
			<div className={styles.columns}>
				{COLUMNS.map((column, index) =>
					!shown(column) ? null : (
						<section data-column={column} key={column}>
							<h2>{t(`column_${column}`)}</h2>
							<div className={styles.cards} ref={refs[index]} />
						</section>
					),
				)}
			</div>
			{tasks.map((row) => (
				<Cards all={all} key={row.workspace} name={row.name} places={places} task={row.workspace} />
			))}
			{COLUMNS.map((column) => {
				const at = places[column];
				const here = chats.filter((chat) => chat.column === column);
				return at === null || at === undefined || here.length === 0
					? null
					: createPortal(<ChatCards chats={here} />, at, column);
			})}
		</div>
	);
}

function Cards({ task, name, places, all }: { task: WorkspaceId; name: string; places: Places; all: boolean }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = usePage(task, useBoardOf(task));
	const noted = useHeld(TaskNotes, { task }, ["tracked"]);
	const now = hold.kind === "ready" ? hold.held.data : undefined;
	const asks = useWaiting(now === undefined ? [] : sessionsOf(now));
	if (now === undefined || noted.kind !== "ready") return null;
	const { tracked } = noted.held.data;
	const subtasks = subtasksOf(now);
	const { done, all: count } = countsOf(subtasks);
	const put = (column: Column, card: ReactNode) => {
		const at = places[column];
		return at === null || at === undefined ? null : createPortal(card, at);
	};
	return (
		<>
			{put(
				columnOf(now, tracked, asks.length),
				<a className={styles.card} data-task-card={task} href={links.href({ kind: "workspace", workspace: task })}>
					<span>{name}</span>
					{count === 0 ? null : (
						<small>
							{done}/{count}
						</small>
					)}
					{asks[0] === undefined ? null : <small data-yours="">{asks[0].description}</small>}
					{now.info.config.paused ? <small>{t("paused")}</small> : null}
					<After tasks={tracked.after} />
				</a>,
			)}
			{all
				? subtasks.map((each) => (
						<div hidden key={each.card.id}>
							{put(
								subtaskColumnOf(each.card, now.info.statuses),
								<a
									className={styles.card}
									data-subtask-card={each.card.id}
									href={
										each.session && endpoint(each.session).conversation
											? `/at/w/${task}/-/~card/${each.card.id}?app=pi.coding.app`
											: links.href({ kind: "workspace", workspace: each.session ?? task })
									}
								>
									<small>{name}</small>
									<span>{each.card.title}</span>
									{["waits", "queued", "stopped", "checking"].includes(each.state) ? (
										<small>{stateWords(each, t)}</small>
									) : null}
								</a>,
							)}
						</div>
					))
				: null}
		</>
	);
}
