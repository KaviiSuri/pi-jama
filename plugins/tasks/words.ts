import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { Subtask } from "./facts.ts";
import { messages } from "./messages.ts";

const useT = () => useMessages(messages).t;
export type T = ReturnType<typeof useT>;

/** A subtask's state in words. */
export function stateWords({ state, after, card }: Subtask, t: T): string {
	if (state === "waits" && card.rest) return card.progress;
	return state === "waits" ? t("state_waits", after.join(", ")) : t(`state_${state}`);
}
