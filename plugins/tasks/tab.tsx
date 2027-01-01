import { NotAvailable, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { AppRoute } from "../board/contract.web.ts";
import { Task } from "./contract.ts";
import { messages } from "./messages.ts";
import { TaskContent } from "./page.tsx";

export function BoardTab({ session, route }: SidePartProps<AppRoute>) {
	const { t } = useMessages(messages);
	const own = useWorkspace(session, ["info"]);
	const parent = own.kind === "ready" ? (own.held.data.info.parent ?? undefined) : undefined;
	const above = useWorkspace(parent, ["info"]);
	if (own.kind === "loading" || (parent && above.kind === "loading")) return null;
	if (own.kind !== "ready" || (parent && above.kind !== "ready")) return <NotAvailable />;
	if (!parent || above.kind !== "ready" || above.held.data.info.kind !== Task.name) return <p>{t("noTask")}</p>;
	return <TaskContent workspace={parent} route={route} embedded />;
}
