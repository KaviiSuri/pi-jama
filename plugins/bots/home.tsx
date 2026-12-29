import { Button } from "@earendil-works/elanor-react";
import { mayMake, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	homePath,
	NotAvailable,
	SettingsIcon,
	useAction,
	useHeld,
	useLinks,
	useThings,
	useWatch,
	useWorkspace,
	type WorkspaceViewProps,
} from "@earendil-works/pi-roam/v1/web";
import { markOf, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo, useState } from "react";
import styles from "./bots.module.css";
import { type Appearance, BotProfile } from "./contract.ts";
import { Avatar, Studio } from "./studio.tsx";

export const labels = { idle: "Idle", working: "Working", needs: "Needs you", paused: "Paused" };

export function useBot(workspace: WorkspaceId) {
	const hold = useWorkspace(workspace, ["info", "children"]);
	const bot = useHeld(BotProfile, { workspace }, ["profile"]);
	const place = hold.kind === "ready" ? hold.held : undefined;
	const held = bot.kind === "ready" ? bot.held : undefined;
	const profile = held?.data.profile;
	const rows = place?.data.children.rows;
	const chats = useMemo(
		() =>
			rows
				?.flatMap(({ workspace, kind, name, presence }) => {
					if (kind !== SessionWorkspace.name || presence.kind !== "present") return [];
					const mark = markOf(presence);
					const needs = presence.attention === "needs-you" || mark === "failed" || mark === "unread";
					return [{ workspace, name, mark, needs, touchedAt: presence.touchedAt }];
				})
				.sort((a, b) => b.touchedAt - a.touchedAt) ?? [],
		[rows],
	);
	// A pause affects only the home shortcut. Keep live work and requests visible.
	const state: keyof typeof labels = chats.some((c) => c.needs)
		? "needs"
		: chats.some((c) => c.mark === "working")
			? "working"
			: profile?.paused
				? "paused"
				: "idle";
	return { name: place?.data.info.name, place, held, profile, chats, state, hold, bot };
}

export function BotHome({ workspace }: WorkspaceViewProps) {
	return <Home key={workspace} workspace={workspace} />;
}
function Home({ workspace }: { workspace: WorkspaceId }) {
	const { name, place, held, profile, chats, state, hold, bot } = useBot(workspace);
	const links = useLinks();
	const makes = useWatch(place?.can.present?.makes);
	const action = useAction(held);
	const [editing, setEditing] = useState<{ name: string; job: string; look: Appearance }>();
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (bot.kind === "failed") return <ErrorLine text={bot.error} />;
	if (name === undefined || !place || !profile)
		return hold.kind === "loading" || bot.kind === "loading" ? null : <NotAvailable />;

	const edit = held?.can.edit;
	const rename = place.can.rename;
	const canStart = place.can.make && makes && mayMake(makes, SessionWorkspace);
	return (
		<div className={styles.page} data-bot-home={workspace}>
			<header className={styles.head}>
				<Avatar look={profile.appearance} size={104} state={state} />
				<div className={styles.identity}>
					<span className={styles.status} data-state={state}>
						{labels[state]}
					</span>
					<h1>{name}</h1>
					<div className={styles.actions}>
						{edit && rename && (
							<Button
								hierarchy="tertiary"
								density="compact"
								iconStart={<EditIcon />}
								disabled={action.pending}
								onClick={() => setEditing({ name, job: profile.job, look: profile.appearance })}
							>
								Edit bot
							</Button>
						)}
						<Button
							hierarchy="tertiary"
							density="compact"
							iconStart={<SettingsIcon />}
							onClick={() => links.open({ kind: "workspace", workspace }, { kind: "settings" })}
						>
							Settings
						</Button>
					</div>
				</div>
			</header>
			<div className={styles.job}>{profile.job}</div>
			<section>
				<header>
					<h2>Chats</h2>
					{canStart && !profile.paused && (
						<a className={styles.primary} href={homePath(["~new", workspace], CodingApp)}>
							<AddIcon /> New chat
						</a>
					)}
				</header>
				{!chats.length && <p>Each chat starts with the same job and its own history.</p>}
				{chats.map((chat) => (
					<a
						key={chat.workspace}
						className={styles.row}
						href={links.href({ kind: "workspace", workspace: chat.workspace })}
					>
						<span className={styles.name}>{chat.name}</span>
						{chat.needs ? (
							<small data-state="needs">
								{chat.mark === "failed" ? "Failed" : chat.mark === "unread" ? "Unread" : "Needs you"}
							</small>
						) : chat.mark === "working" ? (
							<small data-state="working">Working</small>
						) : null}
						<small>
							<TimeAgo at={chat.touchedAt} />
						</small>
					</a>
				))}
				{profile.paused && <p>New chats are paused on this page. Existing chats keep running.</p>}
				{edit && (
					<Button
						hierarchy="tertiary"
						density="compact"
						disabled={action.pending}
						title="Only affects new chats on this page. Existing chats keep running."
						onClick={() => void action.run((ctx) => edit.update({ paused: !profile.paused }, ctx))}
					>
						{profile.paused ? "Resume new chats" : "Pause new chats here"}
					</Button>
				)}
				{!editing && <ErrorLine text={action.error} />}
			</section>
			<Documents workspace={workspace} canMake={!!(place.can.make && makes && mayMake(makes, DocumentKind))} />
			{editing && edit && rename && (
				<Studio
					initial={editing}
					onClose={() => setEditing(undefined)}
					onSave={async (draft) => {
						const result = await action.run(async (ctx) => {
							// Don't overwrite a concurrent Instructions edit when only the name or look changed.
							if (draft.name !== editing.name && draft.name !== name)
								await rename.setName({ name: draft.name }, ctx);
							const job = draft.job !== editing.job.trim() && draft.job !== profile.job;
							const look = draft.look !== editing.look;
							if (job || look)
								await edit.update(
									{ ...(job ? { job: draft.job } : {}), ...(look ? { appearance: draft.look } : {}) },
									ctx,
								);
						});
						if (result.kind === "failed") throw new Error(result.error);
					}}
				/>
			)}
		</div>
	);
}

function Documents({ workspace, canMake }: { workspace: WorkspaceId; canMake: boolean }) {
	const docs = useThings(workspace, { kind: DocumentKind, from: "here" });
	const links = useLinks();
	const [adding, setAdding] = useState(false);
	return (
		<section>
			<header>
				<h2>Shared documents</h2>
				{canMake && (
					<Button density="compact" hierarchy="tertiary" iconStart={<AddIcon />} onClick={() => setAdding(true)}>
						New document
					</Button>
				)}
			</header>
			<p>Mention a document in any chat with this bot to use it there.</p>
			{docs.kind === "failed" && <ErrorLine text={docs.error} />}
			{docs.kind === "ready" &&
				docs.rows.map((row) => (
					<a
						key={row.thing}
						className={styles.row}
						href={links.href({ kind: "thing", workspace, thing: row.thing })}
					>
						<DescriptionIcon />
						<span className={styles.name}>{row.name}</span>
					</a>
				))}
			{adding && (
				<AddThing
					workspace={workspace}
					start={{ kind: DocumentKind.name }}
					opens
					onAdded={() => setAdding(false)}
					onClose={() => setAdding(false)}
				/>
			)}
		</section>
	);
}
