import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { PullRef } from "../../vendor/pulls/contract.ts";
import { chatPullsPlugin } from "./plugin.ts";

const Revision = obj({ head: str(), base: str(), branch: str() });
export const Revisions = chatPullsPlugin.remote("revisions", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { read: method(PullRef, Revision) },
});
