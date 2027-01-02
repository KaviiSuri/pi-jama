import type { ComponentType } from "react";
import { inboxPlugin } from "./plugin.ts";

// A presentation slot only. Contributors receive neither requests nor actions.
type Section = { id: string; component: ComponentType };
export const QuietSections = inboxPlugin.registry<Section, readonly Section[]>("quiet-sections", { version: 1 });
