import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { State } from "./facts.ts";
import { messages } from "./messages.ts";

const useT = () => useMessages(messages).t;
export type T = ReturnType<typeof useT>;

/** A subtask's state in words. */
export function stateWords({ state, after }: { state: State; after: readonly string[] }, t: T): string {
	return state === "waits" ? t("state_waits", after.join(", ")) : t(`state_${state}`);
}
