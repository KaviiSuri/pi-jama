import { bool, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { target } from "./reaction.ts";

// Version zero is the original post, including pre-edit databases. Omitting text deletes.
export const revision = int({ min: 0 });
export const edit = { ...target, revision, text: opt(str({ min: 1, max: 4000 })) };
export const Edit = obj(edit);
export type Edit = Static<typeof Edit>;

export const modified = { revision: opt(revision), deleted: opt(bool()) };
export const Patch = obj({ ...target, revision, text: str(), deleted: bool() });
export type Patch = Static<typeof Patch>;
