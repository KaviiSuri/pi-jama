import { Button } from "@earendil-works/elanor-react";
import { type PersonId, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	ErrorLine,
	SheetFrame,
	useHeld,
	useHeldEach,
	useLinks,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { app } from "../adda/contract.ts";
import type { OverviewProps } from "../adda/contract.web.ts";
import { messageRoute } from "../adda/message-route.ts";
import { After } from "../tasks/after.tsx";
import { useBoardOf, usePage } from "../tasks/board.ts";
import { TaskNotes } from "../tasks/contract.ts";
import { columnOf, countsOf, sessionsOf, subtasksOf } from "../tasks/facts.ts";
import { messages } from "../tasks/messages.ts";
import { useWaiting } from "../tasks/waiting.tsx";
import { stateWords } from "../tasks/words.ts";
import { DiscussionTasks, tasks } from "./contract.ts";
import { grouped, mine, type Source } from "./linked.ts";
import s from "./shared-board.module.css";

export function SharedBoard({ rooms, close }: OverviewProps) {
	const [personal, filter] = useState(false);
	const me = useMe();
	const places = useHeld(RolePlaces, tasks, ["list"]);
	const holds = useHeldEach(
		DiscussionTasks,
		rooms.map(({ workspace }) => ({ workspace })),
		["links"],
	);
	const linked = grouped(
		holds.flatMap((h, i) => (h.kind === "ready" ? [{ ...rooms[i]!, links: h.held.data.links }] : [])),
	);
	const loading = places.kind === "loading" || holds.some((h) => h.kind === "loading");
	if (me?.kind !== "person") return null;
	return (
		<SheetFrame title="Shared board" onClose={close}>
			<div className={s.board}>
				<div className={s.filters}>
					{[false, true].map((value) => (
						<Button
							key={String(value)}
							hierarchy={value === personal ? "secondary" : "tertiary"}
							aria-pressed={personal === value}
							onClick={() => filter(value)}
						>
							{value ? "Mine" : "All"}
						</Button>
					))}
					<small>
						{personal ? "You work on it or are responsible for it." : "Tasks linked from your conversations."}
					</small>
				</div>
				{places.kind === "failed" ? <ErrorLine text={places.error} /> : null}
				<div className={s.list}>
					{places.kind === "ready" &&
						places.held.data.list.rows.map((row) => {
							const sources = linked.get(row.workspace);
							return sources ? (
								<TaskRow
									key={row.workspace}
									task={row.workspace}
									name={row.name}
									project={row.path.at(-2)?.name}
									sources={sources}
									linked={linked}
									person={personal ? me.person : null}
								/>
							) : null;
						})}
					{!loading && places.kind === "ready" && (
						<p className={s.empty}>
							{personal ? "No linked tasks assigned to you." : "No linked tasks to show."}
						</p>
					)}
				</div>
			</div>
		</SheetFrame>
	);
}
function TaskRow({
	task,
	name,
	project,
	sources,
	linked,
	person,
}: {
	task: WorkspaceId;
	name: string;
	project: string | undefined;
	sources: Source[];
	linked: ReadonlyMap<WorkspaceId, Source[]>;
	person: PersonId | null;
}) {
	const nav = useLinks();
	const { t } = useMessages(messages);
	const hold = usePage(task, useBoardOf(task));
	const notes = useHeld(TaskNotes, { task }, ["tracked"]);
	const waiting = useWaiting(hold.kind === "ready" && hold.held.can.read ? sessionsOf(hold.held.data) : []);
	if (hold.kind === "loading" || notes.kind === "loading") return <small>Loading…</small>;
	if (hold.kind !== "ready" || !hold.held.can.read || notes.kind !== "ready") return null;
	const now = hold.held.data;
	const { tracked } = notes.held.data;
	const all = subtasksOf(now);
	const shown = person ? all.filter((row) => mine(row.card, person)) : all;
	if (person && !shown.length) return null;
	const count = countsOf(all);
	return (
		<article className={s.task} data-linked-task={task}>
			<div className={s.heading}>
				<a href={nav.href({ kind: "workspace", workspace: task }, { kind: "app", app: CodingApp, piece: [] })}>
					{name}
				</a>
				<small>
					{t(`column_${columnOf(now, tracked, waiting.length)}`)}
					{now.info.config.paused ? " · Paused" : ""}
				</small>
			</div>
			<div className={s.context}>
				<small>{project}</small>
				{sources.map(({ workspace, name, root }) => (
					<a
						key={`${workspace}:${root}`}
						href={nav.href(
							{ kind: "workspace", workspace },
							{ kind: "app", app, piece: messageRoute.format({ root, reply: 0 }) },
						)}
					>
						{name} · {root}
					</a>
				))}
			</div>
			<After tasks={tracked.after.filter((id) => linked.has(id))} />
			{shown.length > 0 && (
				<details open={person !== null}>
					<summary>{person ? `${shown.length} for me` : `${count.done} of ${count.all} done`}</summary>
					{shown.map((each) => {
						const { card } = each;
						const worker =
							card.worker !== "agent"
								? card.worker.name
								: card.assignee || card.session
									? "Agent assigned"
									: "No agent assigned";
						return (
							<div key={card.id} className={s.item}>
								<span>{card.title}</span>
								<small>
									{stateWords(each, t)} · {worker}
									{card.responsible &&
									(card.worker === "agent" || card.worker.person !== card.responsible.person)
										? ` · Responsible: ${card.responsible.name}`
										: ""}
								</small>
							</div>
						);
					})}
				</details>
			)}
		</article>
	);
}
