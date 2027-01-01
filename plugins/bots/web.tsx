import { Button, SideNavigation } from "@earendil-works/elanor-react";
import { collect, defineFacet, mayMake, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	MakeElsewhere,
	pageHold,
	SmartToyIcon,
	useAction,
	useLinks,
	usePageView,
	useRolePlaces,
	useWatch,
	useWorkspace,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import {
	CodingRailRows,
	CodingRailSections,
	type RailModel,
	type RailRow,
	RailRowView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { useSyncExternalStore } from "react";
import styles from "./bots.module.css";
import { Bot, BotView, messages } from "./contract.ts";
import { DetailSections } from "./external.ts";
import { BotChat, details, labels, useBot } from "./home.tsx";
import { botsPlugin } from "./plugin.ts";
import { Avatar, Studio } from "./studio.tsx";

export default defineFacet((host, self) => {
	host.serve(DetailSections, { compose: (table) => table.map(({ value }) => value) });
	workspacePage(self, Bot, {
		title: messages.message("bot"),
		icon: SmartToyIcon,
		views: [
			{
				id: BotView,
				title: messages.message("chat"),
				component: BotChat,
				route: {
					parse: (piece: readonly string[]) => ({ value: piece[0] === "details", inner: [] }),
					format: (show: boolean) => (show ? ["details"] : []),
				},
			},
		],
	});
	collect(self, CodingRailSections, [{ slot: "body", order: 30, part: botsPlugin.id("shelf"), component: Shelf }]);
	collect(self, CodingRailRows, [
		{
			kind: Bot.name,
			icon: BotIcon,
			line: BotStatus,
			actions: [
				{
					id: botsPlugin.id("details"),
					title: messages.message("home"),
					order: 5,
					icon: SmartToyIcon,
					run: async (row, _ctx, links) => links.open({ kind: "workspace", workspace: row.workspace }, details),
				},
			],
		},
	]);
	collect(self, MakeElsewhere, [{ kind: Bot.name, open: openStudio }]);
	pageHold(self, StudioHost);
	self.contribute(Translations, messages.translations);
});

// Both the native New menu and the shelf open the same studio, including from a phone drawer.
let parent: WorkspaceId | undefined;
const listeners = new Set<() => void>();
function openStudio(place?: WorkspaceId) {
	parent = place;
	for (const tell of listeners) tell();
}
function subscribe(tell: () => void) {
	listeners.add(tell);
	return () => void listeners.delete(tell);
}
function StudioHost() {
	const place = useSyncExternalStore(subscribe, () => parent);
	return place ? <Create key={place} place={place} /> : null;
}
function Create({ place }: { place: WorkspaceId }) {
	const hold = useWorkspace(place, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const links = useLinks();
	return (
		<Studio
			workspace={place}
			onClose={() => openStudio()}
			onSave={async ({ name, job, look, folder }) => {
				const make = held?.can.make;
				if (!make) throw new Error(hold.kind === "failed" ? hold.error : "Can't create a bot here.");
				const result = await action.run((ctx) =>
					make.makeWorkspace(
						{ kind: Bot.name, name, input: { job, appearance: look, ...(folder ? { folder } : {}) } },
						ctx,
					),
				);
				if (result.kind === "failed") throw new Error(result.error);
				if (result.kind === "done") links.open({ kind: "workspace", workspace: result.value.workspace });
			}}
		/>
	);
}

function Shelf({ root, model }: { root: WorkspaceId; model: RailModel }) {
	const hold = useWorkspace(root, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const makes = useWatch(held?.can.present?.makes);
	const create = held?.can.make && makes && mayMake(makes, Bot);
	const places = useRolePlaces(root, { containers: true });
	const parents = new Map<WorkspaceId, WorkspaceId[]>();
	if (places.kind === "ready")
		for (const bot of places.rows) {
			if (bot.kind !== Bot.name || bot.workspace === root) continue;
			const path = bot.path.slice(0, -1).map((part) => part.workspace);
			const parent = path.at(-1);
			if (parent) parents.set(parent, path);
		}
	// Use the built-in row and menu, but give the contact its icon instead of a tree disclosure.
	const page = usePageView();
	const contacts: RailModel = {
		...model,
		state: {
			...model.state,
			useSelected(row) {
				const selected = model.state.useSelected(row);
				return (
					selected ||
					("path" in page && page.path.findLast((part) => part.kind === Bot.name)?.workspace === row.workspace)
				);
			},
		},
		look: (row) => ({ ...model.look(row), lead: "icon" }),
	};
	if (!create && !parents.size) return null;
	return (
		<section aria-label="Bots" className={styles.shelf} data-bots-shelf="">
			<header>
				<strong>Bots</strong>
				{create && (
					<Button hierarchy="tertiary" density="compact" iconStart={<AddIcon />} onClick={() => openStudio(root)}>
						New bot
					</Button>
				)}
			</header>
			{parents.size > 0 && (
				<SideNavigation.Root>
					<SideNavigation.List>
						{Array.from(parents, ([parent, path]) => (
							<Contacts key={parent} parent={parent} path={path} model={contacts} />
						))}
					</SideNavigation.List>
				</SideNavigation.Root>
			)}
		</section>
	);
}
// The native parent level supplies access, presence and menu facts even when folded in Places.
function Contacts({ parent, path, model }: { parent: WorkspaceId; path: WorkspaceId[]; model: RailModel }) {
	const level = model.source.useLevel(parent, path);
	if (level.kind !== "ready") return null;
	return model.level(level.value).places.map((row) =>
		row.kind === "workspace" && row.workspaceKind === Bot.name && row.presence.kind === "present" ? (
			<SideNavigation.Item key={row.workspace}>
				<RailRowView row={row} model={model} />
			</SideNavigation.Item>
		) : null,
	);
}
function BotStatus({ row }: { row: RailRow }) {
	const { state, profile } = useBot(row.workspace);
	return profile ? (
		<small className={styles.status} data-state={state}>
			{labels[state]}
		</small>
	) : null;
}
function BotIcon({ row }: { row: RailRow }) {
	const { name, profile, state } = useBot(row.workspace);
	return profile ? (
		<span data-bot-icon="" title={`${name ?? row.name} · ${labels[state]}`}>
			<Avatar look={profile.appearance} size={24} state={state} />
		</span>
	) : (
		<span data-bot-icon="">
			<SmartToyIcon />
		</span>
	);
}
