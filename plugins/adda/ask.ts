import type { PersonId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ComponentType } from "react";
import type { Continuation } from "./continuation.ts";
import { adda, type Post, type Reply } from "./contract.ts";

// Web-only extension. A picker sees published roots, never the composer draft.
export type AskProps = {
	channel: WorkspaceId;
	thing: ThingId;
	name: string;
	roots: readonly Post[];
	peer?: PersonId;
	continuation?: Continuation;
	replies?: readonly Reply[];
	close: () => void;
	answered: (root: Post) => void;
};
type Picker = ComponentType<AskProps>;
export const AskBot = adda.registry<Picker, Picker | undefined>("ask-bot", { version: 1 });
