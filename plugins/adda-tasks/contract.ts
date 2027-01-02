import {
	arr,
	int,
	method,
	obj,
	PI_WORKSPACE,
	plugin,
	Server,
	ThingId,
	WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { Task } from "../tasks/contract.ts";
export const bridge = plugin("kavii.adda-tasks");
export const tasks = { under: PI_WORKSPACE, kind: Task.name, containers: false, makes: "", activity: false };
export const target = { root: int({ min: 1 }), task: WorkspaceId };
// One live projection per room, for both the open thread and cross-room views.
export const DiscussionTasks = bridge.remote("discussion-tasks", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({ thing: ThingId }),
	state: { links: whileFollowed(arr(obj(target))) },
	methods: { link: method(obj(target)) },
});
