import { Button, IconButton, SideNavigation } from "@earendil-works/elanor-react";
import { bool, type SelectionRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ContextMenu,
	KeyboardArrowDownIcon,
	Menu,
	MoreHorizIcon,
	plugin,
	useLinks,
	useMessages,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useRef } from "react";
import { useAgentPrefix } from "./agent-name.tsx";
import { reminder } from "./attention.ts";
import { change } from "./feed.tsx";
import { messages } from "./messages.ts";
import styles from "./shelf.module.css";

const fold = plugin("kavii.inbox").pageSlot<boolean>("snoozed-fold", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
type Row = SelectionRow<WorkspaceId>;

export function Shelf({ rows }: { rows: Row[] }) {
	const [open, setOpen] = usePageSlot(fold, "rail");
	const { t } = useMessages(messages);
	if (!rows.length) return null;
	return (
		<div data-inbox-shelf={open ? "open" : "folded"}>
			<SideNavigation.Root>
				<SideNavigation.List>
					<SideNavigation.Item>
						<Button
							aria-expanded={open}
							className={`${styles.line} ${styles.fold}`}
							hierarchy="tertiary"
							onClick={() => setOpen(!open)}
						>
							<svg
								aria-hidden="true"
								className={styles.icon}
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="2"
								strokeLinecap="round"
							>
								<circle cx="12" cy="12" r="9" />
								<path d="M12 7v5l3 2" />
							</svg>
							<span className={styles.name}>{t("snoozed")}</span>
							<span className={styles.end}>
								<span className={styles.meta}>{rows.length}</span>
								<span aria-hidden="true" className={styles.chevron}>
									<KeyboardArrowDownIcon />
								</span>
							</span>
						</Button>
					</SideNavigation.Item>
				</SideNavigation.List>
			</SideNavigation.Root>
			{open && (
				<SideNavigation.Root>
					<SideNavigation.List>
						{rows.map((row) => (
							<Chat key={row.row} row={row} />
						))}
					</SideNavigation.List>
				</SideNavigation.Root>
			)}
		</div>
	);
}

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });
function compact(until: Date) {
	const now = new Date();
	if (now.toDateString() === until.toDateString()) return time.format(until);
	now.setHours(0, 0, 0, 0);
	now.setDate(now.getDate() + 7);
	return until < now ? `${day.format(until)} ${time.format(until)}` : date.format(until);
}

function Chat({ row }: { row: Row }) {
	const links = useLinks();
	const { t } = useMessages(messages);
	const menu = usePopup();
	const context = usePopup();
	const anchor = useRef<HTMLSpanElement>(null);
	const prefix = useAgentPrefix(row.row);
	const wake = reminder(row);
	if (!wake) return null;
	const until = new Date(wake);
	const actions = ({ Item }: typeof Menu | typeof ContextMenu) => (
		<>
			<Item closeOnClick onClick={() => void change(row.row, "unread")}>
				{t("wake")}
			</Item>
			<Item
				closeOnClick
				onClick={() => {
					if (anchor.current) void change(row.row, "snooze", anchor.current);
				}}
			>
				{t("reschedule")}
			</Item>
		</>
	);
	return (
		<SideNavigation.Item data-inbox-chat={row.row}>
			<ContextMenu.Root popup={context}>
				<ContextMenu.Trigger
					render={<div className={`${styles.line} ${styles.chat}`} title={full.format(until)} />}
				>
					<a
						className={styles.name}
						href={links.href({ kind: "workspace", workspace: row.row })}
						title={`${prefix}${row.name} · ${full.format(until)}`}
					>
						<span data-inbox-prefix="">{prefix}</span>
						<strong>{row.name}</strong>
					</a>
					<span className={styles.end} ref={anchor}>
						<time className={styles.meta} dateTime={until.toISOString()} title={full.format(until)}>
							{compact(until)}
						</time>
						<Menu.Root popup={menu}>
							<Menu.Trigger
								render={
									<IconButton
										aria-label={`${t("more")}: ${prefix}${row.name}`}
										className={styles.more}
										density="compact"
										hierarchy="tertiary"
									/>
								}
							>
								<MoreHorizIcon />
							</Menu.Trigger>
							<Menu.Portal>
								<Menu.Positioner align="end" sideOffset={4}>
									<Menu.Popup>{actions(Menu)}</Menu.Popup>
								</Menu.Positioner>
							</Menu.Portal>
						</Menu.Root>
					</span>
				</ContextMenu.Trigger>
				<ContextMenu.Portal>
					<ContextMenu.Positioner>
						<ContextMenu.Popup>{actions(ContextMenu)}</ContextMenu.Popup>
					</ContextMenu.Positioner>
				</ContextMenu.Portal>
			</ContextMenu.Root>
		</SideNavigation.Item>
	);
}
