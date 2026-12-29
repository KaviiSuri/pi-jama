// The ways to the page beside its own row in the sidebar: a tile on Home, and a row at the top of the sidebar while its
// switch for things is off, as the page's own row is gone then.
import { Button } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { type Target, useHeld, useLinks, useMessages, useSelection, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { type ComponentProps, useLayoutEffect, useMemo } from "react";
import { Box, ComplaintPages, groupsOf } from "./contract.ts";
import { messages } from "./messages.ts";
import { OpenCount } from "./page.tsx";

/** The page, for those who may read the box. */
function usePage(): { readonly target: Target; readonly count: number } | undefined {
	const box = useHeld(Box, {}, ["open"]);
	const things = useSelection(ComplaintPages, { workspace: PI_WORKSPACE, screen: ComplaintPages.name });
	const open = box.kind === "ready" ? box.held.data.open : undefined;
	const row = things.kind === "ready" ? things.rows[0] : undefined;
	return useMemo(
		() =>
			open === undefined || row === undefined
				? undefined
				: {
						target: { kind: "thing", workspace: row.parent!, thing: row.row },
						count: groupsOf(open).length,
					},
		[open, row],
	);
}

export function ComplaintsRow({ model }: ComponentProps<CodingRailSection["component"]>) {
	return model.thingsShown === "none" ? <Row /> : null;
}

function Row() {
	const { t } = useMessages(messages);
	const links = useLinks();
	const page = usePage();
	if (page === undefined) return null;
	return (
		<Button
			data-complaints-row=""
			hierarchy="tertiary"
			iconStart={<WarningIcon />}
			onClick={() => links.open(page.target)}
		>
			<span>
				{t("complaints")} <OpenCount />
			</span>
		</Button>
	);
}

/** An exclamation mark: each cell its row, column and color. */
const GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 2, "coral"],
		[1, 2, "coral"],
		[2, 2, "coral"],
		[4, 2, "yellow"],
	],
};

export function ComplaintsTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const page = usePage();
	const path = page === undefined ? undefined : links.href(page.target, { kind: "app", app: CodingApp });
	const title = page === undefined || page.count === 0 ? t("complaints") : `${t("complaints")} (${page.count})`;
	useLayoutEffect(() => {
		onTile(path === undefined ? null : { title, glyph: GLYPH, path });
	}, [onTile, path, title]);
	return null;
}
