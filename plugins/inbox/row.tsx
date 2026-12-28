// Inbox where the eye is: a row at the top of the sidebar, and a tile on Home, from where the sidebar isn't in sight.
// Both open Pi Roam's own Inbox. The sidebar falls back to the coding app's count (its page context, which no contract offers:
// were it to go, the row draws nothing and Pi's own icon shows again).
import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { homePath, InboxIcon, namedContext, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useContext, useLayoutEffect } from "react";
import { useInboxCount } from "./feed.tsx";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";

type Entry = {
	readonly count: number | undefined;
	readonly open: () => void;
	readonly close: (() => void) | undefined;
	readonly narrow: boolean;
};
const RailInbox = namedContext<Entry | undefined>("pi.coding.rail-inbox", undefined);

export function InboxRow() {
	const { t } = useMessages(messages);
	const inbox = useContext(RailInbox);
	const count = useInboxCount() ?? inbox?.count ?? 0;
	if (inbox === undefined) return null;
	const { open, close, narrow } = inbox;
	return (
		<Button
			aria-label={count > 0 ? t("inboxCount", count) : undefined}
			aria-pressed={close !== undefined}
			data-kavii-inbox=""
			hierarchy="tertiary"
			iconStart={<InboxIcon />}
			onClick={narrow ? open : (close ?? open)}
		>
			<span className={styles.label}>
				{t("inbox")}
				{count > 0 ? (
					<span aria-hidden="true" className={styles.badge}>
						{count > 99 ? "99+" : count}
					</span>
				) : null}
			</span>
		</Button>
	);
}

/** A tray. */
const GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[1, 0, "blue"],
		[2, 0, "blue"],
		[3, 0, "blue"],
		[4, 0, "blue"],
		[4, 1, "blue"],
		[3, 1, "cyan"],
		[4, 2, "blue"],
		[3, 3, "cyan"],
		[4, 3, "blue"],
		[1, 4, "blue"],
		[2, 4, "blue"],
		[3, 4, "blue"],
		[4, 4, "blue"],
		[0, 2, "yellow"],
		[1, 2, "yellow"],
	],
};

export function InboxTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const count = useInboxCount() ?? 0;
	const here = useWorkspace(PI_WORKSPACE, ["info"]).kind === "ready";
	const title = count > 0 ? `${t("inbox")} (${count})` : t("inbox");
	useLayoutEffect(() => {
		onTile(here ? { title, glyph: GLYPH, path: homePath(["~inbox"], CodingApp) } : null);
	}, [onTile, here, title]);
	return null;
}
