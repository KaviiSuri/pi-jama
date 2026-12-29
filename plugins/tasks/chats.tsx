// A project's chats as cards of its board. They stay plain chats: where one stands is read from its row, as the
// sidebar's mark is.
import { type SelectionRow, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { markOf, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import { answer, type Facts, status } from "../inbox/attention.ts";
import { useClock, useMarks } from "../inbox/marks.ts";
import { messages as inboxMessages } from "../inbox/messages.ts";
import { type Column, chatColumnOf } from "./facts.ts";
import { messages } from "./messages.ts";
import styles from "./tasks.module.css";
import { useWaiting } from "./waiting.tsx";

type Row = {
	readonly workspace: WorkspaceId;
	readonly kind: string;
	readonly name: string;
	readonly presence:
		| { readonly kind: "inert" }
		| ({ readonly kind: "present" } & Pick<SelectionRow, "attention" | "summary" | "marks" | "touchedAt">);
};
export type Chat = {
	facts: Facts;
	snoozed: boolean;
	readonly session: SessionId;
	readonly name: string;
	readonly column: Column;
	readonly mark: ReturnType<typeof markOf>;
	readonly touchedAt: SelectionRow["touchedAt"];
	/** What it asks, in the Inbox's words. */
	readonly ask: string | undefined;
};

/** The chats among a project's `rows`, the last used first, without its lead's. */
export function useChats(rows: readonly Row[], lead: SessionId | null): readonly Chat[] {
	const asks = useWaiting(rows.map((row) => row.workspace));
	const tick = useClock(rows.flatMap(({ presence }) => (presence.kind === "present" ? [presence] : [])));
	return useMemo(
		() =>
			rows
				.flatMap(({ workspace, kind, name, presence }): Chat[] => {
					if (kind !== SessionWorkspace.name || presence.kind !== "present" || workspace === lead) return [];
					const session = sessionOf(workspace);
					const mine = asks.filter((ask) => ask.conversation?.session === session);
					const effective = status(presence, markOf(presence), tick);
					const mark = effective === "snoozed" ? "idle" : effective;
					const column = chatColumnOf(mark, mine.length);
					return [
						{
							facts: presence,
							snoozed: effective === "snoozed" && !mine.length,
							session,
							name,
							column,
							mark,
							touchedAt: presence.touchedAt,
							ask: mine[0]?.description,
						},
					];
				})
				.sort((a, b) => b.touchedAt - a.touchedAt),
		[rows, lead, asks, tick],
	);
}

export function ChatCards({ chats }: { chats: readonly Chat[] }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { t: label } = useMessages(inboxMessages);
	const { write, error, ready } = useMarks();
	return (
		<>
			{error && <small role="alert">{label("failed")}</small>}
			{chats.map(({ session, name, mark, touchedAt, ask, facts, snoozed }) => (
				<div key={session} className={styles.card}>
					<a
						className={styles.chatLink}
						data-chat-card={session}
						href={links.href({ kind: "workspace", workspace: session })}
						key={session}
					>
						<span>
							{mark === "unread" && <span className={styles.unread} aria-label={t("chatUnread")} role="img" />}
							{name}
						</span>
						{ask !== undefined ? (
							<small data-yours="">{ask}</small>
						) : mark === "failed" || mark === "unread" ? (
							<small data-yours="">{t(mark === "failed" ? "chatFailed" : "chatUnread")}</small>
						) : null}
						<small>
							{t("chat")} · <TimeAgo at={touchedAt} />
						</small>
					</a>
					{ready && answer(facts) > 0 && (mark === "idle" || mark === "unread") && (
						<div className={styles.chatActions}>
							<button
								type="button"
								onClick={() => void write({ ...facts, row: session }, mark === "unread" ? "read" : "unread")}
							>
								{label(snoozed ? "wake" : mark === "unread" ? "read" : "markUnread")}
							</button>
							{ask === undefined && facts.attention !== "needs-you" && (
								<button
									type="button"
									onClick={(e) => void write({ ...facts, row: session }, "snooze", e.currentTarget)}
								>
									{label(snoozed ? "reschedule" : "snooze")}
								</button>
							)}
						</div>
					)}
				</div>
			))}
		</>
	);
}
