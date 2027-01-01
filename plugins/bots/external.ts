import { arr, method, obj, PersonId, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ComponentType } from "react";
import { botsPlugin } from "./plugin.ts";

// Server-only: create a session outside the primary-chat pool, even if its integration later disappears.
export const ExternalChats = botsPlugin.local("external-chats", {
	version: 1,
	params: {},
	members: {
		create: method(obj({ workspace: WorkspaceId, person: PersonId, name: str() }), WorkspaceId),
		eligible: method(obj({ workspace: WorkspaceId, sessions: arr(WorkspaceId) }), arr(WorkspaceId)),
		forget: method(obj({ session: WorkspaceId })),
	},
});
type Section = ComponentType<{ workspace: WorkspaceId }>;
export const DetailSections = botsPlugin.registry<Section, readonly Section[]>("detail-sections", { version: 1 });
