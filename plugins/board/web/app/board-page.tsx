// A board below its task's page: its columns with the open card beside them, its settings, or a card's changes.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	ErrorLine,
	NotAvailable,
	useNarrowViewport,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import type { CardId } from "../../contract.ts";
import { BoardScreen } from "../board/board.tsx";
import { BoardSettings } from "../board/settings.tsx";
import styles from "../board.module.css";
import { type BoardHeld, useBoard } from "../board-hold.ts";
import { CardPanel } from "../card/card-panel.tsx";
import { useT } from "../card-state.ts";
import { ChangesPage } from "../changes/changes.tsx";
import { Resizer, useColumn } from "../parts/resizer.tsx";
import { type AppRoute, BOARD, MAIN } from "./route.ts";

export function BoardAt({
	workspace,
	board,
	name,
	route,
}: {
	workspace: WorkspaceId;
	board: ThingId;
	name: string;
	route: ViewRoute<AppRoute>;
}) {
	const hold = useBoard(workspace, board);
	if (hold.kind === "loading") return null;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return <Board held={hold.held} name={name} route={route} thing={board} workspace={workspace} />;
}

/** A board with its open card beside it, or its settings; over the board on a phone. */
function Board({
	held,
	workspace,
	thing,
	name,
	route,
}: {
	held: BoardHeld;
	workspace: WorkspaceId;
	thing: ThingId;
	name: string;
	route: ViewRoute<AppRoute>;
}) {
	const t = useT();
	const narrow = useNarrowViewport();
	const card = route.value.kind === "card" ? route.value.card : undefined;
	const panelStyle = useColumn("panel");
	const onOpen = (next: CardId | undefined) => {
		if (next === undefined) route.go(BOARD);
		else if (card === undefined) route.go({ kind: "card", card: next });
		else route.replace({ kind: "card", card: next });
	};
	if (route.value.kind === "changes")
		return (
			<ChangesPage
				card={route.value.card}
				held={held}
				key={route.value.card}
				onClose={() => route.go({ kind: "card", card: route.value.kind === "changes" ? route.value.card : "" })}
			/>
		);
	if (route.value.kind === "settings")
		return (
			<div className={styles.settingsPage}>
				<header className={styles.boardHead}>
					<button
						aria-label={t("close")}
						className={styles.iconButton}
						onClick={() => route.go(MAIN)}
						type="button"
					>
						<ArrowBackIcon />
					</button>
					<h1>
						{name}: {t("settings")}
					</h1>
				</header>
				<BoardSettings held={held} workspace={workspace} />
			</div>
		);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the open card from anywhere in the board.
		<div
			className={styles.split}
			style={panelStyle}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || card === undefined || event.defaultPrevented) return;
				// The session beside the card has uses of its own for Escape.
				if (
					event.target instanceof HTMLElement &&
					event.target.closest(`.${styles.session}, textarea, input`) !== null
				)
					return;
				onOpen(undefined);
				document.querySelector<HTMLElement>(`[data-card="${card}"]`)?.focus();
			}}
		>
			{narrow && card !== undefined ? null : (
				<BoardScreen
					board={thing}
					held={held}
					name={name}
					onOpen={onOpen}
					onBack={() => route.go(MAIN)}
					onSettings={() => route.go({ kind: "settings" })}
					open={card}
					workspace={workspace}
				/>
			)}
			{narrow || card === undefined ? null : <Resizer column="panel" />}
			{card === undefined ? null : (
				<CardPanel
					board={thing}
					card={card}
					held={held}
					onClose={() => onOpen(undefined)}
					onOpen={onOpen}
					workspace={workspace}
				/>
			)}
		</div>
	);
}
