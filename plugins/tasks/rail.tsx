// A task remains a workspace. Project its sessions in the task's slot without moving them or replacing Pi's rail.

import type { Context } from "@earendil-works/pi-roam/v1";
import { createPortal, useLinks, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import { boardLink } from "./navigation.ts";
import styles from "./tasks.module.css";

// Only a rail section receives the model. Match it to rows in that rail, including the phone drawer.
const models = new WeakMap<Element, RailModel>();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
	listeners.add(fn);
	return () => {
		listeners.delete(fn);
	};
}
export function RailSource({ model }: { model: RailModel }) {
	const anchor = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const rail = anchor.current?.closest("[data-coding-rail]");
		if (!rail) return;
		models.set(rail, model);
		for (const fn of listeners) fn();
		return () => {
			models.delete(rail);
			for (const fn of listeners) fn();
		};
	}, [model]);
	return <span hidden ref={anchor} />;
}

export function SessionRows({ row, lead, children }: { row: RailRow; lead: string; children: ReactNode }) {
	const [item, setItem] = useState<Element | null>(null);
	const anchor = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => setItem(anchor.current?.closest("[data-coding-item]") ?? null), []);
	const rail = item?.closest("[data-coding-rail]");
	const model = useSyncExternalStore(subscribe, () => (rail ? models.get(rail) : undefined));
	return (
		<>
			<span ref={anchor}>{children}</span>
			{item &&
				model &&
				createPortal(
					<Rows model={model} row={row} lead={lead}>
						{children}
					</Rows>,
					item,
				)}
		</>
	);
}

function Rows({ model, row, lead, children }: { model: RailModel; row: RailRow; lead: string; children: ReactNode }) {
	const held = model.source.useLevel(row.workspace, row.path);
	const parent = row.path.at(-2);
	const above = useWorkspace(parent, ["info"]);
	const links = useLinks();
	const { t } = useMessages(messages);
	if (held.kind !== "ready") return null;
	const level = model.level(held.value);
	const chat = level.sessions.find((s) => s.workspace === lead);
	if (!chat || chat.kind !== "workspace" || chat.presence.kind !== "present" || level.places.length) return null;
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	// Archive the task rather than orphaning its board. Pi archives a whole subtree, so don't
	// offer to do it silently when another independently addressable session lives below it.
	const archive = async (ctx: Context) => {
		if (!move || !parent) return;
		if (level.sessions.length > 1) throw new Error(t("independentArchive"));
		if (!window.confirm(t("archiveWarning"))) return;
		await move.archiveWorkspace({ workspace: row.workspace, archived: true }, ctx);
		links.open({ kind: "workspace", workspace: parent });
	};
	const flat: RailModel = {
		...model,
		look: (r) => ({ ...model.look(r), lead: "none" }),
		menus: {
			...model.menus,
			menu: (r, levels) => {
				const menu = model.menus.menu(r, levels);
				if (menu.kind !== "ready" || r.workspace !== lead) return menu;
				const action = menu.end.find((item) => item.id === "pi.coding.archive");
				return {
					...menu,
					items: menu.items.filter((item) => item.id !== "pi.coding.move" && item.id !== "kavii.tasks.become"),
					end: action && move ? [{ ...action, kind: "run", run: archive }] : [],
				};
			},
		},
	};

	return (
		<div className={styles.flat} data-task-sessions={row.workspace}>
			{[chat, ...level.sessions.filter((s) => s !== chat)].map((s) => {
				// The native Pinned section already draws these.
				if (
					s.kind === "workspace" &&
					s.presence.kind === "present" &&
					s.presence.marks["pi.coding.pinned"] === true
				)
					return null;
				const main = s === chat;
				const shown = main && s.name === t("lead") ? { ...s, name: row.name } : s;
				return (
					<div
						className={styles.sessionRow}
						key={s.workspace}
						data-coding-item-of="session"
						data-coding-item={s.workspace}
					>
						<RailRowView model={flat} row={shown} />
						{main && (
							<a
								className={styles.progressLink}
								data-task-progress={row.workspace}
								title={t("taskBoard")}
								href={links.href({ kind: "workspace", workspace: s.workspace }, boardLink())}
							>
								{children ?? t("board")}
							</a>
						)}
					</div>
				);
			})}
		</div>
	);
}
