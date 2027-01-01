import { Button } from "@earendil-works/elanor-react";
import { mayMake, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	NotAvailable,
	SettingsIcon,
	useAction,
	useHeld,
	useLinks,
	useRegistry,
	useThings,
	useWatch,
	useWorkspace,
	type WorkspaceViewProps,
} from "@earendil-works/pi-roam/v1/web";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import {
	LocationPicker,
	markOf,
	TimeAgo,
	useConversationLocation,
	useNearestDefaults,
} from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useMemo, useState } from "react";
import styles from "./bots.module.css";
import { type Appearance, BotProfile, messages } from "./contract.ts";
import { DetailSections } from "./external.ts";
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
	// A pause affects only automatic creation. Keep live work and requests visible.
	const state: keyof typeof labels = chats.some((c) => c.needs)
		? "needs"
		: chats.some((c) => c.mark === "working")
			? "working"
			: profile?.paused
				? "paused"
				: "idle";
	return { name: place?.data.info.name, place, held, profile, chats, state, hold, bot };
}

export const details = { kind: "piece", piece: ["details"] } as const;
export function BotChat({ workspace, route }: WorkspaceViewProps<readonly [], boolean>) {
	if (route.value) return <Home key={workspace} workspace={workspace} />;
	return <Open key={workspace} workspace={workspace} />;
}
function Open({ workspace }: { workspace: WorkspaceId }) {
	const bot = useHeld(BotProfile, { workspace }, []);
	const held = bot.kind === "ready" ? bot.held : undefined;
	const chat = held?.can.chat;
	// Match Pi’s start composer when no default model is configured. Resumes never change models.
	const defaults = useNearestDefaults(workspace);
	const offered = useSessionModels(workspace, "new");
	const loading = defaults.kind === "loading" || offered.kind === "loading";
	const models =
		defaults.kind === "ready" && !defaults.defaults?.model && offered.kind === "ready" ? offered.rows : undefined;
	const model = useMemo(() => firstOffered(models), [models]);
	const links = useLinks();
	const { overlap, error } = useAction(held);
	useEffect(() => {
		if (!chat || loading) return;
		let active = true;
		void overlap((ctx) => chat.openChat(model ? { model } : {}, ctx)).then((result) => {
			if (!active || result.kind !== "done") return;
			const { session } = result.value;
			if (session) links.replace({ kind: "workspace", workspace: session });
			else links.replace({ kind: "workspace", workspace }, details);
		});
		return () => {
			active = false;
		};
	}, [chat, links, overlap, workspace, loading, model]);
	if (bot.kind === "failed") return <ErrorLine text={bot.error} />;
	if (bot.kind !== "loading" && !chat) return <NotAvailable />;
	return error ? (
		<div>
			<ErrorLine text={error} />
			<a href={links.href({ kind: "workspace", workspace }, details)}>Bot details</a>
		</div>
	) : null;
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
			<WorkingFolder workspace={workspace} />
			<section>
				<header>
					<h2>Chat history</h2>
					{(chats.length > 0 || (canStart && !profile.paused)) && (
						<a
							className={styles.primary}
							href={links.href({ kind: "workspace", workspace }, { kind: "piece", piece: [] })}
						>
							Open chat
						</a>
					)}
				</header>
				{!chats.length && <p>No visible chats.</p>}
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
				{profile.paused && <p>Automatic chat creation is paused. Existing chats keep running.</p>}
				{edit && (
					<Button
						hierarchy="tertiary"
						density="compact"
						disabled={action.pending}
						title="Only affects automatic chat creation. Existing chats keep running."
						onClick={() => void action.run((ctx) => edit.update({ paused: !profile.paused }, ctx))}
					>
						{profile.paused ? "Resume automatic chat creation" : "Pause automatic chat creation"}
					</Button>
				)}
				{!editing && <ErrorLine text={action.error} />}
			</section>
			{place.data.children.rows.some((row) => row.kind !== SessionWorkspace.name) && (
				<section>
					<header>
						<h2>Places</h2>
					</header>
					{place.data.children.rows.map((row) =>
						row.kind !== SessionWorkspace.name ? (
							<a
								key={row.workspace}
								className={styles.row}
								href={links.href({ kind: "workspace", workspace: row.workspace })}
							>
								{row.name}
							</a>
						) : null,
					)}
				</section>
			)}
			<Details workspace={workspace} />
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
				<h2>Documents</h2>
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

function WorkingFolder({ workspace }: { workspace: WorkspaceId }) {
	const defaults = useNearestDefaults(workspace);
	const bot = useHeld(BotProfile, { workspace }, []);
	const held = bot.kind === "ready" ? bot.held : undefined;
	const edit = held?.can.edit;
	const action = useAction(held);
	const [draft, setDraft] = useState<{ location: Location; session?: WorkspaceId }>();
	const choice = defaults.kind === "ready" ? defaults.defaults?.location : null;
	const current = choice?.kind === "folder" ? choice.location : null;
	return (
		<section>
			<header>
				<h2>Working folder</h2>
				{edit && defaults.kind === "ready" && !action.pending && (
					<LocationPicker
						workspace={workspace}
						empty={messages.message("choose")}
						value={draft?.location ?? current}
						look="pill"
						onChange={async (location) => {
							const result = await action.run((ctx) => edit.primary({}, ctx));
							if (result.kind === "done") setDraft({ location, ...result.value });
						}}
					/>
				)}
			</header>
			{defaults.kind === "ready" && (
				<p className={styles.path}>
					{current ? `New chats: ${current.folder}` : "Each new chat gets its own scratch folder."}
				</p>
			)}
			{draft && edit && (
				<>
					{draft.session && <PrimaryLocation session={draft.session} />}
					<p className={styles.path}>
						{draft.session ? "Your primary chat and new chats" : "New chats"} will work in{" "}
						<strong>{draft.location.folder}</strong>. Other chats stay where they are. No files move and chat
						history stays intact.
					</p>
					<div className={styles.actions}>
						<Button hierarchy="tertiary" disabled={action.pending} onClick={() => setDraft(undefined)}>
							Cancel
						</Button>
						<Button
							disabled={action.pending}
							onClick={async () => {
								const result = await action.run((ctx) => edit.changeFolder(draft, ctx));
								if (result.kind === "done") setDraft(undefined);
							}}
						>
							Use this folder
						</Button>
					</div>
				</>
			)}
			<ErrorLine text={defaults.kind === "failed" ? defaults.error : action.error} />
		</section>
	);
}
function PrimaryLocation({ session }: { session: WorkspaceId }) {
	const main = useConversationLocation(sessionOf(session), undefined);
	return main.kind === "ready" ? (
		<p className={styles.path}>Primary chat now: {main.chosen?.folder ?? "No folder"}</p>
	) : null;
}

function Details({ workspace }: { workspace: WorkspaceId }) {
	const sections = useRegistry(DetailSections);
	return sections?.map((Part) => <Part key={Part.name} workspace={workspace} />);
}
