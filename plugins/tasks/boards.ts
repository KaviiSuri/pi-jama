// Every place chats are started in has a board, Global and each project, from the start and without anyone opening it.
// Pi lets no plugin add to a project as it is made, so projects are followed and get theirs right after.
import {
	contribute,
	type FacetHost,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SelectionList,
	type ThingId,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, ServerRuntime, serveSelections, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import type { Root } from "../../lib/option-server.ts";
import { ProjectBoard } from "./contract.ts";
import { tasksPlugin } from "./plugin.ts";

const Projects = tasksPlugin.selection("projects", { kinds: [Project], depth: "below", sort: [] });
const AGAIN_MS = 5_000;

/** The boards being looked for or made, by place: asked twice at once, a place still gets one. */
const under = new Map<WorkspaceId, Promise<ThingId>>();

/** The board of `place`, made where it has none. */
export function boardIn(place: WorkspaceId, root: Root): Promise<ThingId> {
	const before = under.get(place);
	if (before !== undefined) return before.catch(() => boardIn(place, root));
	const mine = findOrMake(place, root).finally(() => under.delete(place));
	under.set(place, mine);
	return mine;
}

async function findOrMake(place: WorkspaceId, root: Root): Promise<ThingId> {
	const { list } = await root.get(ThingsList, { workspace: place, kind: ProjectBoard.name, from: "here" });
	const [row] = (await until(list, () => true, root)).rows;
	if (row !== undefined) return row.thing as ThingId;
	const things = await root.get(Things, {});
	const by = { kind: "person", person: await things.owner({}, root) } as const;
	const asked = { workspace: place, name: "Board", input: {}, by };
	// Only what is in Pi itself can be fixed after its place was made; a project's comes back when it is removed.
	const fixed = place === (await things.pi({}, root)) ? ({ fixed: true } as const) : {};
	const { thing } = await makeThing(things, ProjectBoard, { ...asked, ...fixed }, root);
	await until(list, (seen) => seen.rows.some((each) => each.thing === thing), root);
	return thing;
}

export function serveBoards(host: FacetHost<PiRoamPrincipal>): void {
	let look = () => {};
	thingServer(host, ProjectBoard, { implement: () => ({}), deleted: async () => look() });
	serveSelections(host, [Projects]);
	contribute(host, tasksPlugin.id("boards"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (life) => {
			const ended = () => life.abortSignal?.aborted === true;
			while (!ended())
				try {
					await runtime.value.host.root(async (root) => {
						const projects = await root.get(SelectionList, {
							screen: "tasks:boards",
							selection: Projects.name as never,
							workspace: PI_WORKSPACE,
						});
						const watch = await projects.list.watch(root);
						let again: boolean = true;
						let wake = () => {};
						look = () => {
							again = true;
							wake();
						};
						watch.start(async () => look());
						const stop = () => wake();
						root.abortSignal?.addEventListener("abort", stop);
						try {
							const pi = await (await root.get(Things, {})).pi({}, root);
							const over = () => root.abortSignal?.aborted === true;
							while (!over()) {
								again = false;
								while (watch.value.moreAfter) await projects.more(root);
								for (const place of [pi, ...watch.value.rows.map(({ row }) => row as WorkspaceId)])
									await boardIn(place, root);
								await new Promise<void>((resolve) => {
									wake = resolve;
									if (again || over()) resolve();
								});
							}
						} finally {
							look = () => {};
							root.abortSignal?.removeEventListener("abort", stop);
							await watch.stop();
						}
					}, life);
				} catch (error) {
					if (ended()) return;
					reportError("tasks: giving each place its board", error, life);
					await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
				}
		});
	});
}
