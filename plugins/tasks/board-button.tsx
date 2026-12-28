// The way to a place's board from where its chats start: a button under the composer.
import { Button } from "@earendil-works/elanor-react";
import { useMessages, useWorkspace, ViewColumn2Icon } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { askFor } from "./asks.tsx";
import { hasBoard } from "./contract.ts";
import { messages } from "./messages.ts";

export function BoardButton({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const place = useWorkspace(where.session === undefined ? where.workspace : undefined, ["info"]);
	if (where.session !== undefined || place.kind !== "ready" || !hasBoard(place.held.data.info.kind)) return null;
	return (
		<Button
			data-open-board=""
			hierarchy="tertiary"
			iconStart={<ViewColumn2Icon />}
			onClick={() => askFor({ project: where.workspace })}
		>
			{t("board")}
		</Button>
	);
}
