import {
	admin,
	bool,
	editor,
	method,
	obj,
	opt,
	Server,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { InstructionsId } from "@earendil-works/pi-roam/v1/prompt";
import { botsPlugin } from "./plugin.ts";

const Part = str({ min: 1, max: 128 });
export const Appearance = obj({ shape: Part, color: Part, face: Part });
export type Appearance = Static<typeof Appearance>;
const Job = str({ min: 1, max: 50_000 });
export const BotInput = obj({ job: Job, appearance: Appearance });
export type BotInput = Static<typeof BotInput>;
export const Bot = botsPlugin.workspace("bot", {
	leaf: false,
	make: { atLeast: { people: editor, agents: admin } },
	input: BotInput,
});

export const BotView = botsPlugin.view("bot");

// Native Instructions may also be edited outside the bot page, without a length limit.
export const Profile = obj({ job: str(), appearance: Appearance, paused: bool() });
export type Profile = Static<typeof Profile>;
export const BotProfile = botsPlugin.remote("profile", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({ thing: InstructionsId }),
	state: { profile: Profile },
	methods: {
		openChat: method(obj({ model: opt(ModelChoice) }), obj({ session: opt(WorkspaceId) })),
		update: method(obj({ job: opt(Job), appearance: opt(Appearance), paused: opt(bool()) })),
	},
	ticks: { chat: { gives: ["openChat"] }, edit: { gives: ["update"] } },
});
