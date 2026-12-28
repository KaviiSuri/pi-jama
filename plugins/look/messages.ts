import { lookPlugin } from "./plugin.ts";

export const messages = lookPlugin.messages({
	en: {
		section: "Look",
		palette: "Colours",
		paletteHelp: "Light mode always gets Tokyo Night Light. Light, dark or system is chosen under Appearance.",
		night: "Tokyo Night",
		storm: "Tokyo Night Storm",
		pi: "Pi's own",
		haze: "Haze",
		hazeHelp:
			"A picture at the top of the window that fades before the text. To use your own, replace haze.jpg in this plugin's folder and apply.",
		on: "On",
		off: "Off",
	},
});
