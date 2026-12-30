// Wears the chosen palette and the haze on every page, and the rows in a person's settings that choose them.
import { collect, defineFacet, type KindName, Translations } from "@earendil-works/pi-roam/v1";
import { LayersIcon, pageHold, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Theme as Appearance } from "@earendil-works/pi-roam/v1/web/chrome";
import { CodingRailRows, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { PreferenceChoice, preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { HAZE_PATH, HazeChoice, PALETTES, PaletteChoice } from "./contract.ts";
import "./look.module.css";
import { messages } from "./messages.ts";
import { LIGHT, NIGHT, STORM } from "./palettes.ts";
import { wear } from "./remember.ts";
import { tokensFor } from "./tokens.ts";

export default defineFacet((_host, self) => {
	pageHold(self, Wear);
	collect(
		self,
		CodingRailRows,
		retired.map((kind) => ({ kind: kind as KindName, line: RetiredRow })),
	);
	preferenceSection(self, {
		name: "look",
		title: messages.message("section"),
		icon: LayersIcon,
		component: Choices,
	});
	self.contribute(Translations, messages.translations);
});

const DARK = matchMedia("(prefers-color-scheme: dark)");
const follow = (changed: () => void) => {
	DARK.addEventListener("change", changed);
	return () => DARK.removeEventListener("change", changed);
};

function Wear() {
	const [appearance] = usePreference(Appearance);
	const [palette] = usePreference(PaletteChoice);
	const [haze] = usePreference(HazeChoice);
	const system = useSyncExternalStore(follow, () => DARK.matches);
	const dark = appearance === "system" ? system : appearance === "dark";
	useLayoutEffect(() => {
		const tokens =
			palette === "pi"
				? {}
				: dark
					? tokensFor(palette === "storm" ? STORM : NIGHT, "dark")
					: tokensFor(LIGHT, "light");
		wear({ tokens: { ...tokens, "--look-picture": `url("${HAZE_PATH}")` }, haze });
	}, [palette, dark, haze]);
	return null;
}

function Choices() {
	const { t } = useMessages(messages);
	const [palette, setPalette] = usePreference(PaletteChoice);
	const [haze, setHaze] = usePreference(HazeChoice);
	return (
		<>
			<PreferenceChoice
				description={t("paletteHelp")}
				label={t("palette")}
				onPick={setPalette}
				options={PALETTES.map((value) => ({ value, label: t(value) }))}
				value={palette}
			/>
			<PreferenceChoice
				description={t("hazeHelp")}
				label={t("haze")}
				onPick={(next, ctx) => setHaze(next === "on", ctx)}
				options={(["on", "off"] as const).map((value) => ({ value, label: t(value) }))}
				value={haze ? "on" : "off"}
			/>
		</>
	);
}

// Pi keeps seeded rows fixed even after their plugin or kind is retired. Hide only
// the old Global shortcuts in Coding, never their replacements or Settings rows.
const retired = ["kavii.complaints.page", "kavii.complaints.tools", "kavii.skills.library", "oddship.ntfy.settings"];
function RetiredRow({ row }: { row: RailRow }) {
	return row.kind === "thing" && row.fixed ? <span hidden data-look-retired="" /> : null;
}
