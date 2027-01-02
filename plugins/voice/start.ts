// Before the first send there's no session. Keep the same engine, capture and private room
// until the page's normal composer has created a session and delivered its first message.
import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { type VoiceChat, VoiceEngine, type VoiceSettings } from "./voice/engine.ts";

export type Moving = {
	readonly engine: VoiceEngine;
	readonly text: string;
	readonly mixed: boolean;
	readonly workspace: WorkspaceId;
	readonly person: PersonId;
	readonly existing: ReadonlySet<WorkspaceId>;
	target?: string;
};

let moving: Moving | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;

export function moveOut(next: Moving): void {
	moving?.engine.stop();
	moving = next;
	timeout = setTimeout(() => {
		if (moveIn(next)) next.engine.stop();
	}, 20_000);
}

export const movingNow = () => moving;

export function moveIn(next: Moving): boolean {
	if (moving !== next) return false;
	clearTimeout(timeout);
	moving = undefined;
	return true;
}

// A composer button receives no session creation callback. Only accept a new child of
// the chosen place with the reader's own matching first input, never an empty view.
export function matchingPrompt(
	view: ConversationView,
	person: string,
	text: string,
	mixed = false,
): boolean | undefined {
	if (view.before !== undefined) return false;
	const entry = view.entries.find(
		(entry) => entry.model?.[0]?.role === "user" || entry.model?.[0]?.role === "assistant",
	);
	if (!entry) return undefined;
	const author = inputAuthor(entry);
	const message = entry.model?.[0];
	if (
		author?.kind !== "person" ||
		author.person !== person ||
		message?.role !== "user" ||
		typeof message.content === "string"
	)
		return false;
	return saidParts(message.content, entry).some(
		(part) => part.type === "text" && (mixed ? part.text.includes(text) : part.text.trim() === text.trim()),
	);
}

/** The composer takes one final. Any others wait in the engine until moveTo binds its conversation. */
export class StartChat {
	text: string | undefined;
	readonly #submit: (text: string) => void;
	constructor(submit: (text: string) => void) {
		this.#submit = submit;
	}
	get chat(): Omit<VoiceChat, "run"> | undefined {
		if (this.text !== undefined) return undefined;
		return {
			view: undefined,
			chatMode: false,
			agentName: "Pi",
			send: async (text) => {
				if (this.text !== undefined) return;
				this.text = text;
				this.#submit(text);
			},
			stop: async () => ({ restored: [] }),
		};
	}
}

export function startEngine(options: {
	address: () => Promise<string>;
	run: VoiceChat["run"];
	settings: () => VoiceSettings;
	submit: (text: string, engine: VoiceEngine) => void;
	changed: () => void;
}) {
	const start = new StartChat((text) => options.submit(text, engine));
	const engine: VoiceEngine = new VoiceEngine(
		{ address: options.address },
		() => {
			const chat = start.chat;
			return chat && { ...chat, run: options.run };
		},
		options.settings,
		() => {
			if (!engine.running) {
				start.text = undefined;
				const pending = movingNow();
				if (pending?.engine === engine) moveIn(pending);
			}
			options.changed();
		},
		() => true,
	);
	return engine;
}
