import { plugin } from "@earendil-works/pi-roam/v1/web";
import { adda } from "./contract.ts";

// The host supplies no session, selection or draft. The panel uses only
// Adda's authenticated reader and the rooms they explicitly choose.
export const ConversationPanel = plugin(adda.name).component<Record<string, never>>("conversation-panel");

import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ComponentType } from "react";
export type ThreadActionProps = {
	workspace: WorkspaceId;
	name: string;
	root: number;
	reply: ((args: { text: string; request: string }, c: Context) => Promise<number>) | undefined;
};
type Action = ComponentType<ThreadActionProps>;
export const ThreadAction = adda.registry<Action, Action | undefined>("thread-action", { version: 1 });
