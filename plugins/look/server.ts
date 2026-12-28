import { readFile } from "node:fs/promises";
import { pluginFile } from "@earendil-works/chord/plugins";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http, PageHeadScripts } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { HAZE_PATH, HazeChoice, PaletteChoice } from "./contract.ts";
import { lookPlugin } from "./plugin.ts";
import { HEAD } from "./remember.ts";

export default defineFacet((host, self) => {
	self.contribute(Preferences, [PaletteChoice, HazeChoice]);
	self.contribute(PageHeadScripts, { source: HEAD, when: "always" });
	const picture = pluginFile("haze.jpg");
	contribute(host, lookPlugin.id("picture"), (part) => {
		part.contribute(Http, {
			routes: {
				[`GET ${HAZE_PATH}`]: {
					// A style's request carries no sign-in, and a wallpaper is no secret.
					public: true,
					handler: async () => {
						const data = await readFile(picture);
						return {
							kind: "bytes",
							mime: "image/jpeg",
							size: data.length,
							inline: true,
							read: async (offset, length) => data.subarray(offset, offset + length),
							headers: { "Cache-Control": "private, max-age=3600" },
						};
					},
				},
			},
		});
	});
});
