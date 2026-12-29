import { homedir } from "node:os";
import {
	type Context,
	defineFacet,
	invalid,
	PI_WORKSPACE,
	SelectionList,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { admitOwner, OneThing, ServerRuntime, serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import type { Root } from "../../lib/option-server.ts";
import { preview, search } from "./catalog.ts";
import { Library, LibraryPages, messages, Page, skills } from "./contract.ts";
import { list, mutate, readSkill } from "./library.ts";

const Projects = skills.selection("projects", { kinds: [Project], depth: "below", sort: [] });
async function places(root: Root) {
	const machine = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
	const projects = await root.get(SelectionList, {
		workspace: PI_WORKSPACE,
		selection: Projects.name,
		screen: uuidv7(),
	});
	const watch = await projects.list.watch(root);
	watch.start(async () => {});
	try {
		while (watch.value.moreAfter) await projects.more(root);
		const result = [];
		for (const { row, name } of watch.value.rows) {
			const { location } = await nearestDefaults(row as WorkspaceId, root);
			if (location?.kind === "folder" && location.location.machine === machine)
				result.push({ name, folder: String(location.location.folder) });
		}
		return result.sort((a, b) => a.name.localeCompare(b.name));
	} finally {
		await watch.stop();
	}
}
async function checked<T>(fn: () => Promise<T>) {
	try {
		return await fn();
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		throw invalid("args", text, { message: messages.message("problem", text) });
	}
}
export default defineFacet((host) => {
	serveSelections(host, [Projects, LibraryPages]);
	thingServer(host, Page, { implement: () => ({}) });
	const home = homedir();

	host.serve(
		Library,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const at = <T>(project: string, ctx: Context, fn: () => Promise<T>) =>
				checked(async () => {
					if (project && !(await runtime.value.host.root(places, ctx)).some((p) => p.folder === project))
						throw Error("Select a local project.");
					return fn();
				});
			return {
				places: (_, ctx) => runtime.value.host.root(places, ctx),
				list: ({ project }, ctx) => at(project, ctx, () => list(home, project)),
				read: ({ project, scope, id }, ctx) => at(project, ctx, () => readSkill(home, project, scope, id)),
				change: (args, ctx) =>
					at(args.project, ctx, async () => {
						await mutate(home, args.project, args);
						return null;
					}),
				search: ({ query }) => checked(() => search(query)),
				preview: ({ source, name }) => checked(() => preview(source, name)),
			};
		},
		{ admit: admitOwner },
	);
});
