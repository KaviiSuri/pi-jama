import {
	constant,
	defineFacet,
	contribute,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	admitOwner,
	makeThing,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { homedir } from "node:os";
import { join } from "node:path";
import { page, journal, cave, pages } from "./contract.ts";
import { notes } from "./notes.ts";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
function settings() {
	const file = join(homedir(), ".config", "pi-cave", "vault.json");
	try {
		const { folder, workspace } = JSON.parse(readFileSync(file, "utf8"));
		if (
			typeof folder !== "string" ||
			!isAbsolute(folder) ||
			typeof workspace !== "string" ||
			!workspace
		)
			throw Error("Invalid journal configuration");
		return { folder, workspace: workspace as WorkspaceId };
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw e;
	}
}
export default defineFacet((host) => {
	const config = settings();
	if (!config) return;
	serveSelections(host, [pages]);
	const vault = notes(config.folder);
	thingServer(host, page, {
		implement: () => ({ ready: () => constant<boolean>(true) }),
	});
	host.serve(journal, () => ({ ready: constant<boolean>(true), ...vault }), {
		admit: admitOwner,
	});
	contribute(host, cave.id("home"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive((ctx) =>
			runtime.value.host.root(async (root) => {
				const things = await root.get(Things, {});
				await makeThing(
					things,
					page,
					{
						workspace: config.workspace,
						name: "Journal",
						input: {},
						key: "journal",
						by: { kind: "plugin", plugin: cave.name },
					},
					root,
				);
			}, ctx),
		);
	});
});
