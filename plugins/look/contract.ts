// What a person chooses, kept with their account, and where the picture is.
import { bool, oneOf } from "@earendil-works/pi-roam/v1";
import { lookPlugin } from "./plugin.ts";

export const PALETTES = ["night", "storm", "pi"] as const;

export const PaletteChoice = lookPlugin.preference<(typeof PALETTES)[number]>("palette", {
	version: 1,
	schema: oneOf(...PALETTES),
	default: "night",
});

export const HazeChoice = lookPlugin.preference<boolean>("haze", { version: 1, schema: bool(), default: true });

export const HAZE_PATH = lookPlugin.route("haze.jpg");
