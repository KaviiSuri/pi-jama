import { plugin } from "@earendil-works/pi-roam/v1/web";
import { adda } from "./contract.ts";

// The host supplies no session, selection or draft. The panel uses only
// Adda's authenticated reader and the rooms they explicitly choose.
export const ConversationPanel = plugin(adda.name).component<Record<string, never>>("conversation-panel");
