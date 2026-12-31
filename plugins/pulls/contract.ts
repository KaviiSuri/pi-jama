import { bool, editor, method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { PullRef } from "../../vendor/pulls/contract.ts";
import { messages } from "./messages.ts";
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

/** Dismissal only. No approval, GitHub write, or task authority. */
export const Inspect = chatPullsPlugin.request("inspect", {
	version: 1,
	input: PullRef,
	answer: obj({}),
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("inspect"),
	describe: ({ owner, repo, number }) => `Inspect ${owner}/${repo} #${number}`,
});

/** Workers cannot always read the parent workspace. Ask only whether their own session is outside a task. */
export const Chat = chatPullsPlugin.remote("chat", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { ordinary: method(obj({}), bool()) },
});
