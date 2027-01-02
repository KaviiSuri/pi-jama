import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { Direct } from "./dm.ts";
import { Groups } from "./group.ts";

// Do not derive private destinations from the native workspace tree: a Pi
// administrator can see generic workspace metadata without being a member.
export function useDirectRooms() {
	const direct = useHeld(Direct, {}, ["rooms"]);
	const group = useHeld(Groups, {}, ["rooms"]);
	const rooms: { workspace: WorkspaceId; name: string; peer?: PersonId }[] =
		direct.kind === "ready" ? [...direct.held.data.rooms] : [];
	if (group.kind === "ready")
		for (const { workspace, name } of group.held.data.rooms) rooms.push({ workspace, name: `Group · ${name}` });
	return {
		rooms,
		loading: direct.kind === "loading" || group.kind === "loading",
		error: direct.kind === "failed" ? direct.error : group.kind === "failed" ? group.error : undefined,
	};
}
