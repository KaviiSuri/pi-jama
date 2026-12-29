import { type ArchivedRow, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	createPortal,
	ErrorLine,
	useAction,
	useArchived,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./archive-undo.module.css";
import { messages } from "./messages.ts";
import { inboxPlugin } from "./plugin.ts";

const screen = { screen: inboxPlugin.id("archive-undo") };
const lifetime = 7000;

/** Coding portals its menu outside the rail. Match the source item and the local
 * archive command to a new archive entry; a list refresh alone never offers Undo. */
export function ArchiveUndo() {
	const list = useArchived(PI_WORKSPACE, screen);
	const rows = list.kind === "ready" ? list.rows : undefined;
	const source = useRef<string | undefined>(undefined);
	const pending = useRef<{ id: string; at: number } | undefined>(undefined);
	const [offer, setOffer] = useState<{ row: ArchivedRow; until: number }>();
	useLayoutEffect(() => {
		if (!rows) {
			pending.current = undefined;
			source.current = undefined;
			setOffer(undefined);
			return;
		}
		function capture(event: Event) {
			if (!(event.target instanceof Element) || !event.isTrusted) return;
			if (event instanceof KeyboardEvent && !["Enter", " ", "ContextMenu", "F10"].includes(event.key)) return;
			const item = event.target.closest("[data-coding-item], [data-coding-pinned-item]");
			if (item) {
				source.current = item.matches('[data-coding-item-of="session"], [data-coding-pinned-item]')
					? item.querySelector<HTMLElement>("a[data-coding-row]")?.dataset.codingRow
					: undefined;
				return;
			}
			if (!event.target.closest('[data-coding-action="pi.coding.archive"]')) return;
			const id = source.current;
			if (id && !rows?.some((row) => row.workspace === id)) pending.current = { id, at: Date.now() };
			source.current = undefined;
		}
		const events = ["pointerdown", "contextmenu", "keydown", "click"];
		for (const event of events) document.addEventListener(event, capture, true);
		return () => {
			for (const event of events) document.removeEventListener(event, capture, true);
		};
	}, [rows]);
	useLayoutEffect(() => {
		const request = pending.current;
		if (!rows || !request) return;
		const row = rows.find((r) => r.workspace === request.id && r.kind === SessionWorkspace.name);
		if (!row) return;
		pending.current = undefined;
		const now = Date.now();
		if (now - request.at < lifetime && row.archivedAt >= request.at - 1000) setOffer({ row, until: now + lifetime });
	}, [rows]);
	useEffect(() => {
		if (!offer) return;
		const timer = setTimeout(() => setOffer(undefined), Math.max(0, offer.until - Date.now()));
		return () => clearTimeout(timer);
	}, [offer]);
	if (
		!offer ||
		!rows?.some(
			(row) =>
				row.workspace === offer.row.workspace &&
				row.archivedAt === offer.row.archivedAt &&
				row.parent === offer.row.parent,
		)
	)
		return null;
	return createPortal(<Restore key={`${offer.row.workspace}:${offer.row.archivedAt}`} {...offer} />, document.body);
}

function Restore({ row, until }: { row: ArchivedRow; until: number }) {
	const { t } = useMessages(messages);
	const place = useWorkspace(row.parent, ["info"]);
	const held = place.kind === "ready" ? place.held : undefined;
	const action = useAction(held);
	const move = held?.can.move;
	if (!move) return null;
	return (
		<div className={styles.toast} aria-live="polite">
			<span>Archived: {row.name}</span>
			<button
				type="button"
				disabled={action.pending}
				onClick={() => {
					if (Date.now() >= until) return;
					void action.run((ctx) => move.archiveWorkspace({ workspace: row.workspace, archived: false }, ctx));
				}}
			>
				{t("undo")}
			</button>
			<ErrorLine text={action.error} />
		</div>
	);
}
