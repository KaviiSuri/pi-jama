import type { SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { markOf, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { answer, group, reminder, status } from "./attention.ts";
import styles from "./inbox.module.css";
import { type Action, useClock, useMarks } from "./marks.ts";
import { messages } from "./messages.ts";
import { useRequests } from "./requests.ts";
import { useSessions } from "./sessions.ts";
import { useInboxTarget } from "./target.ts";

type Row = SelectionRow<WorkspaceId>;

function state(row: Row, now: number) {
	return status(row, markOf(row), now);
}
const listeners = new Set<() => void>();
function follow(fn: () => void) {
	listeners.add(fn);
	return () => void listeners.delete(fn);
}
type Feed = {
	ready: boolean;
	byId: Map<string, Row>;
	now: number;
	count: number | undefined;
	change: (row: Row, action: Action) => Promise<void>;
};
let current: Feed | undefined;
function publish(feed: Feed | undefined) {
	current = feed;
	for (const fn of listeners) fn();
}
function useFeed() {
	return useSyncExternalStore(follow, () => current);
}
export function useInboxCount() {
	return useFeed()?.count;
}
export function can(id: string, action: Action) {
	const row = current?.byId.get(id);
	if (!row || !current || !answer(row)) return false;
	const kind = state(row, current.now);
	return action === "unread"
		? kind === "idle" || kind === "snoozed"
		: action === "read"
			? kind === "unread" || kind === "snoozed"
			: kind === "unread" || kind === "idle";
}
export async function change(id: string, action: Action) {
	const row = current?.byId.get(id);
	if (row) await current?.change(row, action);
}

/** One live feed for the rail, Home, conversation controls and the native waiting tab. */
export function FeedHold() {
	const sessions = useSessions();
	const requests = useRequests();

	const { t } = useMessages(messages);
	const { write, error, setError, ready } = useMarks();
	const tick = useClock(sessions);
	const feed = useMemo(() => {
		const now = tick;
		const groups = group(sessions, requests ?? [], (row) => state(row, now));
		const count = requests === undefined ? undefined : requests.length + groups.failed.length + groups.unread.length;
		return {
			byId: new Map<string, Row>(sessions.map((row) => [row.row, row])),
			now,
			count,
			change: write,
			ready,
			...groups,
		};
	}, [tick, sessions, requests, write, ready]);
	const rail = useMemo(() => {
		const marks = new Map<string, string>();
		for (const row of sessions) {
			const kind = state(row, tick);
			if (kind === "snoozed" || (kind === "unread" && markOf(row) === "idle")) marks.set(row.row, kind);
		}
		return marks;
	}, [sessions, tick]);
	const target = useInboxTarget(rail);
	useLayoutEffect(() => {
		publish(feed);
	}, [feed]);
	useLayoutEffect(() => () => publish(undefined), []);
	useEffect(() => {
		function key(e: KeyboardEvent) {
			if (
				e.defaultPrevented ||
				e.repeat ||
				e.ctrlKey ||
				e.altKey ||
				e.metaKey ||
				e.shiftKey ||
				!(e.target instanceof HTMLElement) ||
				e.target.closest("input,textarea,select,[contenteditable=true],[role=dialog],[role=menu]")
			)
				return;
			const k = e.key.toLowerCase();
			if (k !== "u" && k !== "h") return;
			const item = e.target.closest<HTMLElement>(
				"[data-inbox-chat],[data-coding-row],[data-coding-session],[data-chat-card]",
			);
			const id =
				item?.dataset.inboxChat ?? item?.dataset.codingRow ?? item?.dataset.codingSession ?? item?.dataset.chatCard;
			if (!id) return;
			const action = k === "h" ? "snooze" : can(id, "read") ? "read" : "unread";
			if (can(id, action)) {
				e.preventDefault();
				void change(id, action);
			}
		}
		document.addEventListener("keydown", key);
		return () => document.removeEventListener("keydown", key);
	}, []);
	return (
		<>
			{error &&
				createPortal(
					<button type="button" aria-live="assertive" className={styles.error} onClick={() => setError(false)}>
						{t("failed")}
					</button>,
					document.body,
				)}
			{target &&
				requests &&
				createPortal(
					<>
						<Section title={t("failures")} rows={feed.failed} />
						<Section title={t("unread")} rows={feed.unread} action="read" />
						<Section title={t("snoozed")} rows={feed.snoozed} action="unread" />
					</>,
					target,
				)}
		</>
	);
}

function Section({ title, rows, action }: { title: string; rows: Row[]; action?: Action }) {
	const links = useLinks();
	const write = useFeed()?.change;
	const { t, locale } = useMessages(messages);
	if (!rows.length || !write) return null;
	return (
		<section className={styles.section} aria-label={title}>
			<div className={styles.heading}>
				<strong>
					{title} · {rows.length}
				</strong>
				{action === "read" && (
					<button
						type="button"
						onClick={async () => {
							for (const row of rows) await write(row, "read");
						}}
					>
						{t("allRead")}
					</button>
				)}
			</div>
			{rows.map((row) => (
				<div className={styles.chat} key={row.row} data-inbox-chat={row.row}>
					<a href={links.href({ kind: "workspace", workspace: row.row })}>
						<span>{row.name}</span>
						<small>
							{action === "unread" ? (
								new Date(reminder(row) ?? 0).toLocaleString(locale, {
									weekday: "short",
									hour: "numeric",
									minute: "2-digit",
								})
							) : (
								<TimeAgo at={row.touchedAt} />
							)}
						</small>
					</a>
					{action && (
						<button type="button" onClick={() => void change(row.row, action)}>
							{action === "read" ? t("read") : t("wake")}
						</button>
					)}
					{action === "read" && (
						<button type="button" onClick={() => void change(row.row, "snooze")}>
							{t("snooze")}
						</button>
					)}
				</div>
			))}
		</section>
	);
}

export function HeaderActions({ session }: { session: string }) {
	const { t } = useMessages(messages);
	const feed = useFeed();
	const row = feed?.byId.get(session);
	const opened = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!row || !feed?.ready || opened.current === session) return;
		opened.current = session;
		if (reminder(row) !== undefined && can(session, "read")) void change(session, "read");
	}, [row, session, feed?.ready]);
	if (!row || (!can(session, "read") && !can(session, "unread"))) return null;
	const action = can(session, "read") ? "read" : "unread";
	return (
		<span className={styles.controls}>
			<button type="button" onClick={() => void change(session, action)}>
				{action === "read" ? t("read") : t("markUnread")}
			</button>
			{can(session, "snooze") && (
				<button type="button" onClick={() => void change(session, "snooze")}>
					{t("snooze")}
				</button>
			)}
		</span>
	);
}
