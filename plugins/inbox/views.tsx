import { oneOf, type RequestView, type SelectionRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal, plugin, useLocate, useMessages, usePageSlot, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { type Category, type Place, projects } from "./grouping.ts";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";
import { QuietSections } from "./quiet.ts";
import type { Surface } from "./target.ts";

type View = "waiting" | "projects" | "history";
const viewSlot = plugin("kavii.inbox").pageSlot<View>("view", {
	initial: "waiting",
	stored: { version: 1, schema: oneOf("waiting", "projects", "history") },
});
type Row = SelectionRow<WorkspaceId>;
type Props = {
	surface: Surface;
	requests: readonly RequestView[];
	feed: { failed: Row[]; unread: Row[]; snoozed: Row[]; change: (row: Row, action: "read") => Promise<void> };
	chat: (row: Row, category: Category) => ReactNode;
};

// A keyed child per distinct source keeps hook order independent of live updates.
type Paths = Map<WorkspaceId, readonly Place[]>;
function Locate({ id, update }: { id: WorkspaceId; update: (fn: (paths: Paths) => Paths) => void }) {
	const location = useLocate({ kind: "workspace", workspace: id });
	const path = location.kind === "ready" ? location.path : undefined;
	useLayoutEffect(() => {
		if (!path) return;
		update((paths) => new Map(paths).set(id, path));
		return () =>
			update((paths) => {
				const next = new Map(paths);
				next.delete(id);
				return next;
			});
	}, [id, path, update]);
	return null;
}

export function Views({ surface, requests, feed, chat }: Props) {
	const { t } = useMessages(messages);
	const sections = useRegistry(QuietSections);
	const [preferred, select] = usePageSlot(viewSlot, "inbox");
	const [filter, setFilter] = useState<"all" | "unread" | "snoozed">("all");
	const [folds, fold] = useState(new Map<string, boolean>());
	const [paths, update] = useState<Paths>(new Map());
	const { tabs, history, rows } = surface;
	const view = history ? "history" : preferred === "projects" ? "projects" : "waiting";
	useLayoutEffect(() => {
		if (preferred === "history" && !history) tabs[1]?.click();
	}, [preferred, history, tabs]);
	const waiting = requests.length + feed.failed.length;

	const categories = view === "projects" ? filter : "waiting";
	const byId = new Map<string, RequestView>(requests.map((r) => [r.request, r]));
	const sources = new Set<WorkspaceId>();
	function path(id?: WorkspaceId) {
		if (id) sources.add(id);
		return (id && paths.get(id)) || [];
	}
	const entries = [];
	if (!history) {
		if (categories === "all" || categories === "waiting") {
			for (const node of rows) {
				const key = node.dataset.codingInboxItem!;
				const request = byId.get(key);
				entries.push({
					key,
					category: "waiting" as const,
					node,
					path: path(request?.conversation?.session ?? request?.workspace),
				});
			}
		}
		for (const category of ["waiting", "unread", "snoozed"] as const) {
			if (categories !== "all" && categories !== category) continue;
			for (const row of category === "waiting" ? feed.failed : feed[category])
				entries.push({ key: row.row, category, row, path: path(row.row) });
		}
	}
	const groups = projects(entries);
	const items: ReactNode[] = [];
	const order = new Map<HTMLElement, number>();
	let index = 0;
	function add(key: string, body: ReactNode) {
		items.push(
			<li key={key} style={{ order: index++ }}>
				{body}
			</li>,
		);
	}
	for (const group of groups) {
		const count = group.waiting + group.unread + group.snoozed;
		const title = group.name || t("otherPlaces");
		const summary = [
			group.waiting && t("waitingCount", group.waiting),
			group.unread && t("unreadCount", group.unread),
			group.snoozed && t("snoozedCount", group.snoozed),
		]
			.filter(Boolean)
			.join(" · ");
		const foldKey = `${categories}:${group.id}:${!!group.waiting}`;
		const open = count === 1 || (folds.get(foldKey) ?? (group.waiting > 0 || categories !== "all"));
		const onlyBoard = group.boards.size === 1 ? [...group.boards.values()][0]?.name : undefined;
		const label = (
			<>
				<strong>
					{title}
					{onlyBoard && <span> / {onlyBoard}</span>}
				</strong>
				{(count > 1 || view === "projects") && <small>{summary}</small>}
			</>
		);
		add(
			`project:${group.id}`,
			count === 1 ? (
				<div className={styles.project}>{label}</div>
			) : (
				<button
					type="button"
					className={styles.project}
					aria-expanded={open}
					onClick={() => fold(new Map(folds).set(foldKey, !open))}
				>
					{label}
				</button>
			),
		);
		if (!open) continue;
		for (const [board, section] of group.boards) {
			if (!onlyBoard && section.name) add(`board:${board}`, <div className={styles.board}>{section.name}</div>);
			for (const entry of section.rows) {
				if (entry.node) order.set(entry.node, index++);
				else add(entry.key, chat(entry.row, entry.category));
			}
		}
	}
	if (categories === "all") for (const { id, component: Section } of sections ?? []) add(`quiet:${id}`, <Section />);
	// Do not reparent React-owned rows. Keep menus, Undo, pagination and the
	// request drawer anchored to their original elements.
	const container = rows[0]?.parentElement;
	useLayoutEffect(() => {
		if (history) return;
		container?.classList.add(styles.grouped);
		for (const row of rows) {
			const position = order.get(row);
			if (position === undefined) row.dataset.inboxFolded = "";
			else row.style.order = String(position);
		}
		return () => {
			container?.classList.remove(styles.grouped);
			for (const row of rows) {
				delete row.dataset.inboxFolded;
				row.style.removeProperty("order");
			}
		};
	}, [history, container, rows, order]);
	const more = requests.length - rows.length;
	return (
		<>
			{[...sources].map((id) => (
				<Locate key={id} id={id} update={update} />
			))}
			<nav className={styles.views} aria-label={t("inbox")}>
				{(["waiting", "projects", "history"] as const).map((name) =>
					name === "history" && !tabs[1] ? null : (
						<button
							type="button"
							key={name}
							aria-pressed={view === name}
							onClick={() => {
								select(name);
								setFilter("all");
								if ((name === "history") !== history) tabs[name === "history" ? 1 : 0]?.click();
							}}
						>
							{t(name)}
							{name === "waiting" && waiting > 0 && <span className={styles.badge}>{waiting}</span>}
							{name === "projects" && view !== "projects" && feed.unread.length > 0 && (
								<small>{t("unreadCount", feed.unread.length)}</small>
							)}
						</button>
					),
				)}
			</nav>
			{view === "projects" && (
				<div className={styles.filters}>
					{(["all", "unread", "snoozed"] as const).map((key) => (
						<button type="button" aria-pressed={filter === key} key={key} onClick={() => setFilter(key)}>
							{t(key)}
							{key !== "all" && ` · ${feed[key].length}`}
						</button>
					))}
					{filter !== "snoozed" && feed.unread.length > 0 && (
						<button
							type="button"
							onClick={async () => {
								for (const row of feed.unread) await feed.change(row, "read");
							}}
						>
							{t("allRead")}
						</button>
					)}
				</div>
			)}
			{!history && (
				<div className={styles.results} data-filter={categories}>
					{more > 0 && (categories === "waiting" || categories === "all") && (
						<p className={styles.quiet}>{t("remaining", more)}</p>
					)}
					{container ? createPortal(items, container) : <ul className={styles.grouped}>{items}</ul>}
					{!entries.length && (
						<p className={styles.quiet}>{view === "waiting" ? t("caughtUp") : t("noActivity")}</p>
					)}
				</div>
			)}
		</>
	);
}
