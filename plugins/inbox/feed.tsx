import type { SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { markOf, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AgentName, RequestPath } from "./agent-name.tsx";
import { answer, canUndo, group, reminder, type SnoozeUndo, status, wakeOrder } from "./attention.ts";
import styles from "./inbox.module.css";
import { type Action, snoozeEvent, useClock, useMarks } from "./marks.ts";
import { messages } from "./messages.ts";
import { wakeLabel } from "./picker.tsx";
import { useRequests } from "./requests.ts";
import { useSessions } from "./sessions.ts";
import { Shelf } from "./shelf.tsx";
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
	snoozed: Row[];
	asked: Set<string | undefined>;
	byId: Map<string, Row>;
	now: number;
	count: number | undefined;
	change: (row: Row, action: Action, anchor?: HTMLElement) => Promise<void>;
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
			: !current.asked.has(id) &&
				row.attention !== "needs-you" &&
				(kind === "unread" || kind === "idle" || kind === "snoozed");
}
export async function change(id: string, action: Action, anchor?: HTMLElement) {
	const row = current?.byId.get(id);
	if (row) await current?.change(row, action, anchor);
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
		groups.snoozed.sort(wakeOrder);
		const asked = new Set<string | undefined>(requests?.map((r) => r.conversation?.session));
		const count = requests === undefined ? undefined : requests.length + groups.failed.length + groups.unread.length;
		return {
			byId: new Map<string, Row>(sessions.map((row) => [row.row, row])),
			now,
			asked,
			count,
			change: write,
			ready,
			...groups,
		};
	}, [tick, sessions, requests, write, ready]);
	const rail = useMemo(() => {
		const marks = new Map<string, string>();
		for (const row of feed.snoozed) marks.set(row.row, "snoozed");
		for (const row of feed.unread) {
			if (markOf(row) === "idle") marks.set(row.row, "unread");
		}
		return marks;
	}, [feed]);
	const { target, sources } = useInboxTarget(rail);
	const [undo, setUndo] = useState<SnoozeUndo>();
	useEffect(() => {
		const receive = (event: Event) => setUndo((event as CustomEvent<SnoozeUndo>).detail);
		window.addEventListener(snoozeEvent, receive);
		return () => window.removeEventListener(snoozeEvent, receive);
	}, []);
	useEffect(() => {
		if (!undo) return;
		const timer = setTimeout(() => setUndo(undefined), 7000);
		return () => clearTimeout(timer);
	}, [undo]);
	const last = undo && feed.byId.get(undo.id);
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
				void change(id, action, item ?? e.target);
			}
		}
		document.addEventListener("keydown", key);
		return () => document.removeEventListener("keydown", key);
	}, []);
	return (
		<>
			{Array.from(sources, ([request, { titles, actions }]) => (
				<RequestPath
					key={request}
					request={request}
					titles={titles}
					actions={actions}
					waiting={requests?.find((row) => row.request === request)}
				/>
			))}
			{undo &&
				last &&
				!feed.asked.has(last.row) &&
				canUndo(last, undo, tick) &&
				createPortal(
					<div aria-live="polite" className={styles.undo}>
						{t("snoozed")} · {wakeLabel(undo.until)}{" "}
						<button
							type="button"
							onClick={() => {
								setUndo(undefined);
								if (canUndo(last, undo, Date.now())) void write(last, { restore: undo.previous });
							}}
						>
							{t("undo")}
						</button>
					</div>,
					document.body,
				)}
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

export function SnoozedRail() {
	const feed = useFeed();
	return feed?.snoozed.length ? <Shelf rows={feed.snoozed} /> : null;
}
function Section({ title, rows, action }: { title: string; rows: Row[]; action?: Action }) {
	const links = useLinks();
	const write = useFeed()?.change;
	const { t } = useMessages(messages);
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
						<AgentName session={row.row} name={row.name} />
						<small>{action === "unread" ? wakeLabel(reminder(row) ?? 0) : <TimeAgo at={row.touchedAt} />}</small>
					</a>
					{action && (
						<button type="button" onClick={() => void change(row.row, action)}>
							{action === "read" ? t("read") : t("wake")}
						</button>
					)}
					{action && (
						<button type="button" onClick={(e) => void change(row.row, "snooze", e.currentTarget)}>
							{t(action === "read" ? "snooze" : "reschedule")}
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
		if (reminder(row) !== undefined && state(row, Date.now()) === "unread" && can(session, "read"))
			void change(session, "read");
	}, [row, session, feed?.ready]);
	if (!row || (!can(session, "read") && !can(session, "unread"))) return null;
	const snoozed = state(row, Date.now()) === "snoozed";
	const action = !snoozed && can(session, "read") ? "read" : "unread";
	return (
		<span className={styles.controls}>
			<button type="button" onClick={() => void change(session, action)}>
				{snoozed ? t("wake") : action === "read" ? t("read") : t("markUnread")}
			</button>
			{can(session, "snooze") && (
				<button type="button" onClick={(e) => void change(session, "snooze", e.currentTarget)}>
					{t(snoozed ? "reschedule" : "snooze")}
				</button>
			)}
		</span>
	);
}
