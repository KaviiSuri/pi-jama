// The palettes: Tokyo Night as Kavii's BB theme has it (github.com/krehel/bb-plugin-tokyo-night, whose colours are
// tokyo-night-vscode-theme's, MIT). Each dark one is paired with Tokyo Night Light.

export type Scheme = "light" | "dark";

/** A palette's source colours; `tokens.ts` makes Pi Roam's tokens of them. */
export type Palette = {
	readonly bg: string;
	readonly bgDeep: string;
	readonly surface: string;
	readonly surface2: string;
	readonly fieldBg: string;
	readonly borderSubtle: string;
	readonly borderStrong: string;
	readonly text: string;
	readonly textSecondary: string;
	readonly textMuted: string;
	readonly brand: string;
	readonly brandInk: string;
	readonly error: string;
	readonly success: string;
	readonly warn: string;
};

const DARK = {
	text: "#c0caf5",
	textSecondary: "#9aa5ce",
	textMuted: "#7a83ab",
	brand: "#7aa2f7",
	error: "#f7768e",
	success: "#9ece6a",
	warn: "#e0af68",
} as const;

export const NIGHT: Palette = {
	...DARK,
	bg: "#1a1b26",
	bgDeep: "#16161e",
	surface: "#1f2230",
	surface2: "#1f2230",
	fieldBg: "#16161e",
	borderSubtle: "#2a2e42",
	borderStrong: "#414868",
	brandInk: "#1a1b26",
};

export const STORM: Palette = {
	...DARK,
	bg: "#24283b",
	bgDeep: "#1f2335",
	surface: "#292e42",
	surface2: "#292e42",
	fieldBg: "#1f2335",
	borderSubtle: "#343a55",
	borderStrong: "#545c7e",
	brandInk: "#24283b",
};

export const LIGHT: Palette = {
	bg: "#d5d6db",
	bgDeep: "#cbccd1",
	surface: "#dfe0e5",
	surface2: "#dfe0e5",
	fieldBg: "#e3e4e8",
	borderSubtle: "#c1c2c9",
	borderStrong: "#9699a3",
	text: "#343b58",
	textSecondary: "#4f5573",
	textMuted: "#6c7086",
	brand: "#34548a",
	brandInk: "#d5d6db",
	error: "#8c4351",
	success: "#385f0d",
	warn: "#8f5e15",
};
