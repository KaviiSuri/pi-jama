import { Button } from "@earendil-works/elanor-react";
import { collect, defineFacet, mayMake, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	MakeElsewhere,
	pageHold,
	SmartToyIcon,
	useAction,
	useLinks,
	useWatch,
	useWorkspace,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows, CodingRailSections, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useSyncExternalStore } from "react";
import styles from "./bots.module.css";
import { Bot, BotView } from "./contract.ts";
import { BotHome, labels, useBot } from "./home.tsx";
import { botsPlugin } from "./plugin.ts";
import { Avatar, Studio } from "./studio.tsx";

const messages = botsPlugin.messages({ en: { bot: "Bot", home: "Bot home" } });
export default defineFacet((_host, self) => {
	workspacePage(self, Bot, {
		title: messages.message("bot"),
		icon: SmartToyIcon,
		views: [{ id: BotView, title: messages.message("home"), component: BotHome }],
	});
	collect(self, CodingRailSections, [{ slot: "body", order: 30, part: botsPlugin.id("shelf"), component: Shelf }]);
	collect(self, CodingRailRows, [{ kind: Bot.name, icon: BotIcon }]);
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
			onClose={() => openStudio()}
			onSave={async ({ name, job, look }) => {
				const make = held?.can.make;
				if (!make) throw new Error(hold.kind === "failed" ? hold.error : "Can't create a bot here.");
				const result = await action.run((ctx) =>
					make.makeWorkspace({ kind: Bot.name, name, input: { job, appearance: look } }, ctx),
				);
				if (result.kind === "failed") throw new Error(result.error);
				if (result.kind === "done") links.open({ kind: "workspace", workspace: result.value.workspace });
			}}
		/>
	);
}

function Shelf({ root }: { root: WorkspaceId }) {
	const hold = useWorkspace(root, ["children"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const makes = useWatch(held?.can.present?.makes);
	const create = held?.can.make && makes && mayMake(makes, Bot);
	const bots =
		held?.data.children.rows.filter((row) => row.kind === Bot.name && row.presence.kind === "present") ?? [];
	if (!create && !bots.length) return null;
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
			{bots.length > 0 && (
				<div className={styles.strip}>
					{bots.map((row) => (
						<Shortcut key={row.workspace} workspace={row.workspace} name={row.name} />
					))}
				</div>
			)}
		</section>
	);
}
function Shortcut({ workspace, name }: { workspace: WorkspaceId; name: string }) {
	const links = useLinks();
	const { profile, state } = useBot(workspace);
	const title = profile ? `${name} · ${labels[state]}` : name;
	return (
		<a aria-label={title} title={title} href={links.href({ kind: "workspace", workspace })} data-state={state}>
			<span className={styles.face}>
				{profile ? <Avatar look={profile.appearance} size={42} state={state} /> : <SmartToyIcon />}
			</span>
			<span className={styles.name}>{name}</span>
		</a>
	);
}
function BotIcon({ row }: { row: RailRow }) {
	const { name, profile, state } = useBot(row.workspace);
	return profile ? (
		<span title={`${name ?? row.name} · ${labels[state]}`}>
			<Avatar look={profile.appearance} size={24} state={state} />
		</span>
	) : (
		<SmartToyIcon />
	);
}
