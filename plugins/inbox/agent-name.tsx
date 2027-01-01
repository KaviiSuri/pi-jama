import type { RequestId, RequestView, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal, useLocate, useRequest } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";
import { Clarify } from "./clarify.tsx";
import { agentPrefix } from "./paths.ts";
import { destination } from "./wait-what.ts";

export function useAgentPrefix(workspace?: WorkspaceId, legacyAsker?: string) {
	const location = useLocate(workspace ? { kind: "workspace", workspace } : undefined);
	return location.kind === "ready" ? agentPrefix(location.path, legacyAsker) : "";
}

export function AgentName({ session, name }: { session: WorkspaceId; name: string }) {
	const prefix = useAgentPrefix(session);
	return (
		<span>
			<span data-inbox-prefix="">{prefix}</span>
			<strong>{name}</strong>
		</span>
	);
}

export function RequestPath({
	request,
	titles,
	waiting,
}: {
	request: RequestId;
	titles: HTMLElement[];
	waiting: RequestView | undefined;
}) {
	// History and directly linked requests aren't in the actionable feed.
	const other = useRequest(waiting ? undefined : request);
	const view = waiting ?? other.view;
	const session = view?.conversation?.session;
	const prefix = useAgentPrefix(session ?? view?.workspace, session ? undefined : view?.asker);
	const same = !session || view?.workspace === session;
	useLayoutEffect(() => {
		if (!prefix) return;
		const labels = titles.map((title) => {
			const label = document.createElement("span");
			label.dataset.inboxPrefix = same ? "same" : "";
			label.textContent = prefix;
			title.before(label);
			return label;
		});
		return () => {
			for (const label of labels) label.remove();
		};
	}, [titles, prefix, same]);
	if (!view || !destination(view)) return null;
	const actions = titles
		.map(
			(title) => title.closest("[data-coding-inbox-item]")?.querySelector("[data-coding-inbox-more]")?.parentElement,
		)
		.find(Boolean);
	return actions ? createPortal(<Clarify row={view} />, actions) : null;
}
