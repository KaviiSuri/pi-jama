// A task's page: before any chat, what it is, where it stands, what it needs from the reader and what happened last,
// all worked out from its board. Below that its subtasks and one field to say something. Everything deeper (the board,
// a subtask, its changes, the settings) is the board plugin's, drawn at the same address.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Heading, TextArea } from "@earendil-works/elanor-react";
import { type Context, type SessionId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	ConfirmPopover,
	ErrorLine,
	homePath,
	NotAvailable,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useWorkspace,
	type ViewRoute,
	type WorkspaceViewProps,
} from "@earendil-works/pi-roam/v1/web";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useRef, useState } from "react";
import type { BoardId } from "../board/contract.ts";
import { type AppRoute, BoardFrame } from "../board/contract.web.ts";
import { endpoint } from "../board/shared/address.ts";
import { Unfinished } from "./after.tsx";
import { useBoardOf, usePage } from "./board.ts";
import { type Comment, Task, TaskNotes } from "./contract.ts";
import { chatOf, countsOf, isOver, type Subtask, sessionsOf, subtasksOf, taskStart } from "./facts.ts";
import { messages } from "./messages.ts";
import { boardLink } from "./navigation.ts";
import styles from "./tasks.module.css";
import { useWaiting } from "./waiting.tsx";
import { stateWords, type T } from "./words.ts";

export function TaskPage({ workspace, route }: WorkspaceViewProps<readonly [], AppRoute>) {
	if (route.value.kind === "main") return <TaskContent workspace={workspace} route={route} embedded={false} />;
	return <BoardAddress workspace={workspace} route={route} />;
}

type ContentProps = { workspace: WorkspaceId; route: ViewRoute<AppRoute> };

// Existing Inbox and copied card URLs address a task. Resolve them here, not at each caller.
// A backlog task, an archived lead or a reader without access keeps the standalone view.
function BoardAddress({ workspace, route }: ContentProps) {
	const links = useLinks();
	const line = usePage(workspace, useBoardOf(workspace));
	const children = useWorkspace(workspace, ["children"]);
	const now = line.kind === "ready" ? line.held.data : undefined;
	const lead = now && (now.orchestrator.session ?? chatOf(now));
	const target =
		children.kind === "ready"
			? children.held.data.children.rows.find(
					(child) => child.workspace === lead && child.presence.kind === "present",
				)?.workspace
			: undefined;
	useEffect(() => {
		if (target) links.replace({ kind: "workspace", workspace: target }, boardLink(route.value));
	}, [links, target, route.value]);
	if (target || children.kind === "loading" || line.kind === "loading") return null;
	return <TaskContent workspace={workspace} route={route} embedded={false} />;
}

export function TaskContent({ workspace, route, embedded }: ContentProps & { embedded: boolean }) {
	const board = useBoardOf(workspace);
	const place = useWorkspace(workspace, ["info"]);
	const name = place.kind === "ready" ? place.held.data.info.name : "";
	if (board === undefined) return null;
	if (route.value.kind !== "main") return <BoardFrame board={board} name={name} route={route} workspace={workspace} />;
	return <Overview embedded={embedded} board={board} go={(to) => route.go(to)} name={name} workspace={workspace} />;
}

function Overview({
	embedded,
	workspace,
	board,
	name,
	go,
}: {
	workspace: WorkspaceId;
	board: BoardId;
	name: string;
	embedded: boolean;
	go: (to: AppRoute) => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = usePage(workspace, board);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const now = useNow();
	const yours = useWaiting(held === undefined ? [] : sessionsOf(held.data));
	const noted = useHeld(TaskNotes, { task: workspace }, ["tracked"]);
	const notes = noted.kind === "ready" ? noted.held : undefined;
	const starting = useAction(notes);
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (held === undefined) return <NotAvailable />;
	const { info, orchestrator } = held.data;
	const subtasks = subtasksOf(held.data);
	const counts = countsOf(subtasks);
	const { settings, write } = held.can;
	const { paused } = info.config;
	const newest = subtasks.reduce<Subtask | undefined>(
		(last, each) => (last === undefined || each.card.changedAt > last.card.changedAt ? each : last),
		undefined,
	);
	const lead = orchestrator.session;
	const chat = lead ?? chatOf(held.data);
	const startState = taskStart(held.data);
	const started = startState === "started";
	const {
		labels = [],
		closed = false,
		comments = [],
		shaped = false,
		told = false,
		after = [],
	} = notes?.data.tracked ?? {};
	// One agent has the task to itself: its chat is the task, and there are no subtasks to show.
	const own = lead === null && chat !== null ? subtasks.find((each) => each.card.session === chat) : undefined;
	const alone = chat !== null && (subtasks.length === 0 || (subtasks.length === 1 && own !== undefined));
	const set = (change: { shaped?: boolean; after?: WorkspaceId[]; told?: false }) =>
		void starting.run((ctx) => notes!.plain.set(change, ctx));
	const where = [
		counts.all === 0
			? t(
					!started
						? shaped
							? "column_shaped"
							: "column_backlog"
						: yours.length > 0
							? "leadAsks"
							: lead === null
								? "working"
								: "leadWorking",
				)
			: t("done", counts.done, counts.all),
		...(counts.all > 0 && !started ? [t("notStarted")] : []),
		...(closed ? [t("closed")] : []),
		...(counts.running > 0 ? [t("running", counts.running)] : []),
		...(counts.checking > 0 ? [t("checking", counts.checking)] : []),
		...(counts.waiting > 0 ? [t("waiting", counts.waiting)] : []),
		...(paused ? [t("paused")] : []),
	];
	const page = (
		<div className={styles.page} data-task={workspace}>
			<header className={styles.head}>
				<Heading className={styles.title} level={1} size={3}>
					{name}
				</Heading>
				{started || closed || notes === undefined ? null : told ? (
					<Button data-unstart="" hierarchy="secondary" onClick={() => set({ told: false })}>
						{t("unstart")}
					</Button>
				) : (
					<Button data-shape="" hierarchy="secondary" onClick={() => set({ shaped: !shaped })}>
						{t(shaped ? "unshape" : "shape")}
					</Button>
				)}
				{startState !== "available" || closed || told || notes === undefined ? null : (
					<Button
						data-start=""
						disabled={starting.pending}
						hierarchy="primary"
						onClick={() =>
							void starting
								.run((ctx) => notes.plain.start({}, ctx))
								.then((result) => {
									if (result.kind === "done" && result.value.session !== null)
										links.open({ kind: "workspace", workspace: result.value.session });
								})
						}
					>
						{t("start")}
					</Button>
				)}
				{settings === undefined || !started ? null : (
					<Button
						data-pause={paused ? "on" : "off"}
						disabled={action.pending}
						hierarchy="secondary"
						onClick={() =>
							void action.run((ctx) => settings.configure({ config: { ...info.config, paused: !paused } }, ctx))
						}
					>
						{t(paused ? "resume" : "pause")}
					</Button>
				)}
				{own !== undefined && own.card.branch !== "" ? (
					<Button hierarchy="tertiary" onClick={() => go({ kind: "changes", card: own.card.id })}>
						{t("changes")}
					</Button>
				) : null}
				<Button hierarchy="tertiary" onClick={() => go({ kind: "board" })}>
					{t("board")}
				</Button>
				<Button hierarchy="tertiary" onClick={() => go({ kind: "settings" })}>
					{t("settings")}
				</Button>
				{isOver(counts) ? <Archive workspace={workspace} chat={chat} /> : null}
			</header>
			<Goal
				goal={info.goal}
				save={settings === undefined ? undefined : (goal) => action.run((ctx) => settings.setGoal({ goal }, ctx))}
			/>
			<dl className={styles.facts}>
				<dt>{t("progress")}</dt>
				<dd data-progress="">{where.join(" · ")}</dd>
				<dt>{t("you")}</dt>
				<dd data-yours={yours.length > 0 ? "" : undefined}>
					{yours.length === 0
						? t("nothingForYou")
						: yours.map((each) => (
								<a href={homePath(["~inbox", each.request], CodingApp)} key={each.request}>
									{each.description}
								</a>
							))}
				</dd>
				{newest === undefined ? null : (
					<>
						<dt>{t("last")}</dt>
						<dd>
							{newest.card.title}: {lower(stateWords(newest, t))}, {ago(newest.card.changedAt, now, t)}
						</dd>
					</>
				)}
				{notes === undefined || (started && after.length === 0) ? null : (
					<WaitsFor
						after={after}
						fixed={started}
						set={(next) => set({ after: next })}
						task={workspace}
						told={told}
					/>
				)}
				{labels.length === 0 ? null : (
					<>
						<dt>{t("labels")}</dt>
						<dd>{labels.join(", ")}</dd>
					</>
				)}
				{chat === null || alone ? null : (
					<>
						<dt>{t(lead === null ? "chat" : "lead")}</dt>
						<dd>
							<a href={links.href({ kind: "workspace", workspace: chat as unknown as WorkspaceId })}>
								{t("openLead")}
							</a>
						</dd>
					</>
				)}
			</dl>
			<ErrorLine text={action.error ?? starting.error} />
			{subtasks.length === 0 || alone ? null : (
				<section>
					<h2>{t("subtasks")}</h2>
					<ol className={styles.subtasks}>
						{subtasks.map((each) => (
							<li data-state={each.state} data-subtask={each.card.id} key={each.card.id}>
								<span className={styles.dot} />
								{each.session && endpoint(each.session).conversation ? (
									<button
										type="button"
										className={styles.name}
										onClick={() => go({ kind: "card", card: each.card.id })}
									>
										{each.card.title} · Helper
									</button>
								) : each.session === null ? (
									<span className={styles.name}>{each.card.title}</span>
								) : (
									<a className={styles.name} href={links.href({ kind: "workspace", workspace: each.session })}>
										{each.card.title}
									</a>
								)}
								<span className={styles.state}>
									{each.card.assignee && each.state === "idle" ? "Assigned" : stateWords(each, t)}
								</span>
								{each.card.branch !== "" || each.card.landed !== null ? (
									<button onClick={() => go({ kind: "changes", card: each.card.id })} type="button">
										{t("changes")}
									</button>
								) : null}
								<button onClick={() => go({ kind: "card", card: each.card.id })} type="button">
									{t("details")}
								</button>
							</li>
						))}
					</ol>
				</section>
			)}
			{comments.length === 0 ? null : <Comments comments={comments} now={now} />}
			{write === undefined || alone ? null : (
				<Say
					comment={started || notes === undefined ? undefined : (text, ctx) => notes.plain.comment({ text }, ctx)}
					held={held}
				/>
			)}
		</div>
	);
	if (embedded || !alone) return page;
	return (
		<div className={styles.split}>
			{page}
			<div className={styles.chat}>
				<SessionFrame session={chat as SessionId} />
			</div>
		</div>
	);
}

/** The tasks before this one, to add to and take from by hand. */
function WaitsFor({
	task,
	after,
	fixed,
	told,
	set,
}: {
	task: WorkspaceId;
	told: boolean;
	after: readonly WorkspaceId[];
	fixed: boolean;
	set: (after: WorkspaceId[]) => void;
}) {
	const { t } = useMessages(messages);
	const own = useWorkspace(task, ["info"]);
	const above = useWorkspace(own.kind === "ready" ? (own.held.data.info.parent ?? undefined) : undefined, [
		"children",
	]);
	const rows = above.kind === "ready" ? above.held.data.children.rows : [];
	const others = rows.filter(
		(row) => row.kind === Task.name && row.workspace !== task && !after.includes(row.workspace),
	);
	if (after.length === 0 && others.length === 0) return null;
	return (
		<>
			<dt>{t("waitsFor")}</dt>
			<dd>
				{after.map((each) => (
					<Unfinished key={each} task={each}>
						{(name) => (
							<div data-waits-for={each}>
								{name}{" "}
								{fixed ? null : (
									<button
										aria-label={t("stopWaiting", name)}
										onClick={() => set(after.filter((other) => other !== each))}
										type="button"
									>
										×
									</button>
								)}
							</div>
						)}
					</Unfinished>
				))}
				{fixed || others.length === 0 ? null : (
					<select
						aria-label={t("addWait")}
						className={styles.add}
						onChange={(event) => set([...after, event.target.value as WorkspaceId])}
						value=""
					>
						<option value="">{t("addWait")}</option>
						{others.map((row) => (
							<option key={row.workspace} value={row.workspace}>
								{row.name}
							</option>
						))}
					</select>
				)}
				{told ? <div data-told="">{t("startsItself")}</div> : null}
			</dd>
		</>
	);
}

type PageHeld = Extract<ReturnType<typeof usePage>, { kind: "ready" }>["held"];

type Call = (ctx: Context) => Promise<unknown>;

/** What was said on the task itself; a subtask's comments are on its own page. */
function Comments({ comments, now }: { comments: readonly Comment[]; now: number }) {
	const { t } = useMessages(messages);
	return (
		<section>
			<h2>{t("comments")}</h2>
			<ol className={styles.comments}>
				{comments.map((each) => (
					<li key={`${each.at}${each.by}`}>
						<span className={styles.state}>
							{each.by}, {ago(each.at, now, t)}
						</span>
						<Markdown text={each.text} />
					</li>
				))}
			</ol>
		</section>
	);
}

/** One field: words for the lead (before anyone started: a comment), or a subtask of the reader's own. */
function Say({
	held,
	comment,
}: {
	held: PageHeld;
	comment: ((text: string, ctx: Context) => Promise<unknown>) | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [text, setText] = useState("");
	const id = useRef(uuidv7());
	const write = held.can.write;
	const send = (call: Call) =>
		void action.run(call).then((result) => {
			if (result.kind !== "done") return;
			id.current = uuidv7();
			setText("");
		});
	const empty = text.trim() === "" || action.pending;
	const [first = "", ...rest] = text.trim().split("\n");
	return (
		<section className={styles.say}>
			<TextArea
				aria-label={t(comment === undefined ? "say" : "sayFirst")}
				onValueChange={setText}
				placeholder={t(comment === undefined ? "say" : "sayFirst")}
				rows={3}
				value={text}
			/>
			<div>
				<Button
					data-tell=""
					disabled={empty}
					hierarchy="primary"
					onClick={() =>
						send((ctx) =>
							comment === undefined
								? write!.tell({ id: id.current, text: text.trim() }, ctx)
								: comment(text.trim(), ctx),
						)
					}
				>
					{t(comment === undefined ? "tellLead" : "comment")}
				</Button>
				<Button
					data-add=""
					disabled={empty}
					hierarchy="secondary"
					onClick={() =>
						send((ctx) =>
							write!.create(
								{
									cards: [
										{
											title: first.slice(0, 200),
											description: rest.join("\n").trim() || first,
											begin: comment === undefined ? "now" : "backlog",
										},
									],
								},
								ctx,
							),
						)
					}
				>
					{t("addSubtask")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</section>
	);
}

function Goal({ goal, save }: { goal: string; save: ((goal: string) => Promise<{ kind: string }>) | undefined }) {
	const { t } = useMessages(messages);
	const [text, setText] = useState<string>();
	if (text !== undefined && save !== undefined)
		return (
			<div className={styles.say}>
				<TextArea aria-label={t("goal")} onValueChange={setText} rows={10} value={text} />
				<div>
					<Button
						hierarchy="primary"
						onClick={() => void save(text.trim()).then((result) => result.kind === "done" && setText(undefined))}
					>
						{t("save")}
					</Button>
					<Button hierarchy="tertiary" onClick={() => setText(undefined)}>
						{t("cancel")}
					</Button>
				</div>
			</div>
		);
	return (
		<section className={styles.spec} data-spec="">
			<h2>{t("goal")}</h2>
			{goal.trim() === "" ? <p>{t("noGoal")}</p> : <Markdown text={goal} />}
			{save === undefined ? null : (
				<button onClick={() => setText(goal)} type="button">
					{t("editGoal")}
				</button>
			)}
		</section>
	);
}

/** A finished task goes as one: its place with every session in it. */
function Archive({ workspace, chat }: { workspace: WorkspaceId; chat: string | null }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const own = useWorkspace(workspace, ["info", "children"]);
	const parent =
		own.kind === "ready" && own.held.data.info.present ? (own.held.data.info.parent ?? undefined) : undefined;
	const above = useWorkspace(parent, ["info"]);
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	if (move === undefined || parent === undefined || own.kind !== "ready") return null;
	if (chat && own.held.data.children.rows.some((child) => child.workspace !== chat))
		return <small>{t("independentArchive")}</small>;
	return (
		<ConfirmPopover
			act={t("archive")}
			onConfirm={async (ctx) => {
				await move.archiveWorkspace({ workspace, archived: true }, ctx);
				links.open({ kind: "workspace", workspace: parent });
			}}
			text={t("archiveText")}
			title={t("archiveSure")}
			trigger={<Button hierarchy="secondary">{t("archive")}</Button>}
		/>
	);
}

const lower = (text: string) => `${text.slice(0, 1).toLowerCase()}${text.slice(1)}`;

function ago(at: number, now: number, t: T): string {
	const minutes = Math.floor((now - at) / 60_000);
	if (minutes < 1) return t("now");
	if (minutes < 60) return t("minutes", minutes);
	if (minutes < 60 * 24) return t("hours", Math.floor(minutes / 60));
	return t("days", Math.floor(minutes / 1440));
}

function useNow(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}
