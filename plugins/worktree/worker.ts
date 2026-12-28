import { defineFacet } from "@earendil-works/pi-roam/v1";
import { beginWith } from "../../lib/option-worker.ts";
import { WithWorktree } from "./contract.ts";
import { chatWorktreePlugin } from "./plugin.ts";

export default defineFacet((host) => beginWith(host, chatWorktreePlugin.id("begin"), WithWorktree));
