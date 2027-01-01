import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { boardPlugin } from "../plugin.ts";
// Admission and freezing share one Durable commit boundary. Only one mailbox batch
// can be in flight per address, so only the last receipt can need replay.
export const Helpers = defineDoc<{
	created: Record<string, ConversationKey>;
	frozen: Record<string, boolean>;
	last: Record<string, string>;
}>({
	kind: boardPlugin.id("helpers"),
	scope: "session",
	version: 1,
	initial: () => ({ created: {}, frozen: {}, last: {} }),
	checkpointWhen: () => true,
});
