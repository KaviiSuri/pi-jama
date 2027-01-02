import { Button, IconButton } from "@earendil-works/elanor-react";
import type { Context, PersonId } from "@earendil-works/pi-roam/v1";
import { defineFacet, idOf, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	ArrowBackIcon,
	appView,
	ChatBubbleIcon,
	Components,
	componentOf,
	ErrorLine,
	GroupIcon,
	homePath,
	ManageDialog,
	MenuIcon,
	NotAvailable,
	thingPage,
	useAction,
	useMe,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { type HomeTileProps, homePart } from "@earendil-works/pi-roam/v1/web/home";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import s from "./adda.module.css";
import { AskBot } from "./ask.ts";
import { Download, Downloads } from "./attachment-view.tsx";
import type { Reply } from "./contract.ts";
import { adda, app, Channel, Log, messages, type Post, Space } from "./contract.ts";
import { ConversationPanel, ThreadAction } from "./contract.web.ts";
import { ConversationPicker } from "./conversation-panel.tsx";
import { DM } from "./dm.ts";
import { DocumentLinks } from "./document-view.tsx";
import { EditAction, Edits, useCurrent } from "./edit-view.tsx";
import { GroupDM } from "./group.ts";
import type { Draft } from "./mention.ts";
import { MentionScope } from "./mention-picker.tsx";
import { ContinueBot, MessageComposer, MessageText, type Send } from "./message-composer.tsx";
import { type MessageWindow, messageRoute, seek, type WindowReader } from "./message-route.ts";
import { PinAction, PinScope, PinsButton } from "./pin-view.tsx";
import { Online } from "./presence-view.tsx";
import { ReactionFeed, ReactionSource, Reactions } from "./reactions.tsx";
import { FollowButton, Reading, UnreadBar, useReading, useReadVisible } from "./reading.tsx";
import { Spaces } from "./spaces.tsx";
import t from "./thread.module.css";
import { advance, mergeReplies, missedReplies, prepend, refreshCounts } from "./timeline.ts";
import { ConversationShown } from "./typing-view.tsx";
import type { Address } from "./unread.ts";
export default defineFacet((host, self) => {
	host.serve(ThreadAction, { compose: (table) => table[0]?.value });
	host.serve(AskBot, { compose: (table) => table[0]?.value });
	self.contribute(Components, [componentOf(ConversationPanel, Compact)]);
	homePart(self, { slot: "tile", part: adda.id("tile"), component: Tile });
	self.contribute(Translations, messages.translations);
	appView(self, {
		id: app,
		title: messages.message("app"),
		icon: ChatBubbleIcon,
		component: Adda,
		route: messageRoute,
	});
	workspacePage(self, GroupDM, {
		title: messages.message("group"),
		icon: GroupIcon,
		face: { share: false, manage: [] },
	});
	workspacePage(self, DM, { title: messages.message("dm"), icon: ChatBubbleIcon, face: { share: false, manage: [] } });
	workspacePage(self, Space, { title: messages.message("space"), icon: ChatBubbleIcon });
	workspacePage(self, Channel, { title: messages.message("channel"), icon: ChatBubbleIcon });
	thingPage(self, Log, {
		title: messages.message("chat"),
		icon: ChatBubbleIcon,
		views: [],
		face: { share: false, manage: [] },
	});
});
function Adda({ path, route }: AppProps<Address | null>) {
	const me = useMe();
	if (!me) return null;
	if (me.kind !== "person") return <NotAvailable />;
	const target = path.at(-1)?.workspace;
	return (
		<Spaces
			key={`${me.person}:${target}:${route.value?.root}:${route.value?.reply}`}
			linked={!!route.value}
			storageKey={`kavii.adda:${me.person}`}
			target={target}
			room={(channel, open) => (
				<Room
					key={channel.workspace}
					address={channel.workspace === target ? route.value : null}
					live={() => route.replace(null)}
					workspace={channel.workspace}
					direct={!!channel.direct}
					peer={channel.peer}
					name={channel.name}
					open={open}
				/>
			)}
		/>
	);
}
function Compact({ shown }: { shown: boolean }) {
	return (
		<ConversationShown.Provider value={shown}>
			<ConversationPicker
				room={({ workspace, name, direct }, open) => (
					<Room
						key={workspace}
						workspace={workspace}
						name={name}
						direct={direct}
						open={open}
						compact
						address={null}
						live={() => {}}
					/>
				)}
			/>
		</ConversationShown.Provider>
	);
}
function Room({
	compact = false,
	address,
	live,
	workspace,
	name,
	open,
	direct,
	peer,
}: {
	compact?: boolean;
	address: Address | null;
	live: () => void;
	direct: boolean;
	peer?: PersonId;
	workspace: WorkspaceId;
	name: string;
	open: () => void;
}) {
	const list = useThings(workspace, { kind: Log, from: "here" });
	const row = list.kind === "ready" ? list.rows.find((r) => r.fixed) : undefined;
	const log = useThing(Log, workspace, row && idOf(Log, row), [
		"latest",
		"recent",
		"reactionChange",
		"edits",
		"following",
		"cursor",
		"unread",
	]);
	const place = useWorkspace(workspace, ["info"]);
	const [sharing, share] = useState(false);
	const canShare = !compact && !direct && place.kind === "ready" && place.held.can.share;
	return (
		<PinScope
			revision={log.kind === "ready" ? (log.held.data.edits?.at(-1)?.version ?? 0) : 0}
			workspace={!direct && log.kind === "ready" && log.held.can.read ? workspace : undefined}
		>
			<header>
				<IconButton
					hierarchy="tertiary"
					className={compact ? undefined : s.menu}
					aria-label={compact ? "Back to conversations" : "Channels"}
					onClick={open}
				>
					{compact ? <ArrowBackIcon /> : <MenuIcon />}
				</IconButton>
				<h1 title={name}>
					{direct ? "@" : "#"} {name}
				</h1>
				{!direct && log.kind === "ready" && log.held.can.read && <Online workspace={workspace} />}
				<PinsButton />
				{canShare && (
					<Button hierarchy="tertiary" iconStart={<GroupIcon />} onClick={() => share(true)}>
						Share
					</Button>
				)}
			</header>
			{sharing && canShare && <ManageDialog workspace={workspace} onClose={() => share(false)} />}
			{log.kind === "ready" &&
			log.held.can.read &&
			log.held.data.latest &&
			log.held.data.recent &&
			log.held.data.edits ? (
				<MentionScope.Provider
					value={
						place.kind === "ready" &&
						row &&
						(direct ? peer && place.held.data.info.kind === DM.name : place.held.data.info.kind === Channel.name)
							? { channel: workspace, thing: row.thing, name, peer }
							: null
					}
				>
					<ReactionSource.Provider
						value={{
							change: log.held.data.reactionChange?.[0] ?? null,
							read: log.held.can.read.reactions,
							write: log.held.can.write?.react,
						}}
					>
						<Reading.Provider
							value={{
								through: log.held.data.cursor?.[0]?.through ?? 0,
								notices: log.held.data.unread?.toReversed() ?? [],
								following: log.held.data.following ?? [],
								follow: log.held.can.read.follow,
								seen: log.held.can.read.seen,
							}}
						>
							<Edits.Provider
								value={{
									changes: log.held.data.edits,
									read: log.held.can.read.patches,
									write: address ? undefined : log.held.can.write?.edit,
								}}
							>
								<Downloads.Provider value={log.held.can.read.download}>
									<Destination
										workspace={workspace}
										address={address}
										live={live}
										latest={log.held.data.latest}
										recent={log.held.data.recent}
										thread={log.held.can.read.thread}
										reply={log.held.can.write?.reply}
										name={`${direct ? "@" : "#"}${name}`}
										older={log.held.can.read.older}
										send={log.held.can.write?.send}
									/>
								</Downloads.Provider>
							</Edits.Provider>
						</Reading.Provider>
					</ReactionSource.Provider>
				</MentionScope.Provider>
			) : log.kind === "loading" && (!row ? list.kind === "loading" : true) ? null : (
				<NotAvailable />
			)}
		</PinScope>
	);
}
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
type TimelineProps = WindowReader & {
	workspace: WorkspaceId;
	latest: readonly Post[];
	recent: readonly Reply[];
	reply: ThreadProps["reply"];
	send: Send | undefined;
	name: string;
};
function Destination({ address, live, ...props }: TimelineProps & { address: Address | null; live: () => void }) {
	const [page, set] = useState<MessageWindow | null>();
	const { overlap, error } = useAction();
	// biome-ignore lint/correctness/useExhaustiveDependencies: parent is keyed by workspace and message address.
	useLayoutEffect(() => {
		if (address)
			void overlap((c) => seek(props, address, c)).then((r) => {
				if (r.kind === "done") set(r.value);
			});
	}, []);
	if (!address) return <Timeline {...props} />;
	return (
		<>
			<Button hierarchy="secondary" onClick={live}>
				Go to latest messages
			</Button>
			<ErrorLine text={error} />
			{page === null ? (
				<NotAvailable />
			) : page ? (
				<Timeline
					{...props}
					send={undefined}
					reply={undefined}
					latest={page.posts}
					recent={page.replies}
					linked={page}
				/>
			) : null}
		</>
	);
}
function Timeline({
	workspace,
	latest,
	recent,
	thread,
	reply,
	older,
	send,
	name,
	linked,
}: TimelineProps & { linked?: MessageWindow }) {
	const [selected, select] = useState<Post | undefined>(linked?.replies.length ? linked.post : undefined);
	const trigger = useRef<HTMLButtonElement>(null);
	const feed = useRef<HTMLDivElement>(null);
	const bottom = useRef(true);
	const [loaded, setPosts] = useState(latest);
	const { rows: posts, problem } = useCurrent("post", loaded);
	const anchor = useRef<{ node: Element; top: number } | null>(null);
	useLayoutEffect(() => {
		setPosts((current) => advance(current, latest, recent));
	}, [latest, recent]);
	const windowReplies = useRef(recent);
	const load = useAction();
	const refresh = useAction();
	const last = useRef(recent.at(-1)?.id ?? 0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: snapshot the loaded range only when the reply window jumps.
	useLayoutEffect(() => {
		windowReplies.current = recent;
		if (!linked && missedReplies(last.current, recent)) {
			const first = posts[0]?.id;
			let before = latest[0]?.id;
			void refresh.overlap(async (ctx) => {
				while (first && before && before > first) {
					const page = await older({ before }, ctx);
					setPosts((current) => refreshCounts(current, page, []));
					before = page[0]?.id;
				}
			});
		}
		last.current = recent.at(-1)?.id ?? 0;
	}, [recent]);
	const { notices } = useReading();
	const jumpLoad = useAction();
	const destination = useRef<Address | null>(null);
	const [resume, setResume] = useState<Address>();
	const error = useReadVisible(feed, posts, jumpLoad.pending || !!linked);
	async function jump(address: Address) {
		const result = await jumpLoad.run(async (ctx) => {
			let before = posts[0]?.id;
			const pages: (readonly Post[])[] = [];
			while (before && before > address.root) {
				const page = await older({ before }, ctx);
				if (!page.length) break;
				pages.push(page);
				before = page[0]?.id;
			}
			return pages.reverse().flat();
		});
		if (result.kind !== "done") return;
		destination.current = address;
		bottom.current = false;
		setPosts((current) => [...prepend(current, result.value)]);
	}
	useLayoutEffect(() => {
		const address = destination.current;
		if (!address) return;
		destination.current = null;
		const post = posts.find((p) => p.id === address.root);
		const node = feed.current?.querySelector<HTMLElement>(`article[data-post="${address.root}"]`);
		node?.scrollIntoView({ block: "center" });
		if (address.reply && post) {
			trigger.current = node?.querySelector("button[aria-expanded]") ?? null;
			setResume(address);
			select(post);
		}
	}, [posts]);
	// A long reconnect can replace the timeline while its thread remains open.
	const detached = selected && !posts.some((p) => p.id === selected.id);
	const fallback = useCurrent("post", detached ? [selected] : []);
	const root = selected && (posts.find((p) => p.id === selected.id) ?? fallback.rows[0]);
	function toggle(button?: HTMLButtonElement, post?: Post) {
		const target = button ?? trigger.current;
		if (target) anchor.current = { node: target, top: target.getBoundingClientRect().top };
		trigger.current = target;
		setResume(undefined);
		select(post);
	}
	const first = posts[0]?.id;
	// biome-ignore lint/correctness/useExhaustiveDependencies: restore the viewport after a page or new post changes the DOM.
	useLayoutEffect(() => {
		const el = feed.current;
		const saved = anchor.current;
		anchor.current = null;
		if (!el) return;
		if (saved?.node.isConnected) el.scrollTop += saved.node.getBoundingClientRect().top - saved.top;
		else if (bottom.current) el.scrollTop = el.scrollHeight;
		if (!root) {
			trigger.current?.focus({ preventScroll: true });
			trigger.current = null;
		}
	}, [posts, root]);
	async function earlier() {
		if (!first) return;
		const result = await load.run((ctx) => older({ before: first }, ctx));
		if (result.kind !== "done") return;
		const node = feed.current?.querySelector("article");
		if (node) {
			anchor.current = { node, top: node.getBoundingClientRect().top };
			bottom.current = false;
		}
		const updates = windowReplies.current;
		setPosts((current) => refreshCounts(prepend(current, result.value), [], updates));
	}

	return (
		<div className={t.split}>
			<div className={t.channel}>
				{!linked && <UnreadBar latest={posts.at(-1)?.id ?? 0} pending={jumpLoad.pending} jump={jump} />}
				{error}
				<ErrorLine text={jumpLoad.error} />
				<div
					ref={feed}
					className={s.feed}
					role="log"
					aria-label={`Messages in ${name}`}
					onScroll={(e) => {
						const el = e.currentTarget;
						bottom.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
					}}
				>
					{first && first > 1 && (
						<button type="button" disabled={load.pending} onClick={earlier}>
							Earlier messages
						</button>
					)}
					<ErrorLine text={refresh.error} />
					<ErrorLine text={load.error} />
					{!first && <div className={s.empty}>Start the conversation in {name}.</div>}
					{problem}
					{fallback.problem}
					<ReactionFeed items={posts}>
						{posts.map((p, i) => (
							<Fragment key={p.id}>
								{(!i || date.format(posts[i - 1]!.at) !== date.format(p.at)) && (
									<div className={s.day}>
										<b>{date.format(p.at)}</b>
									</div>
								)}
								<Message p={p} marked={linked?.post.id === p.id}>
									{(send || p.replies > 0) && (
										<button
											type="button"
											className={t.link}
											aria-expanded={root?.id === p.id}
											onClick={(e) => toggle(e.currentTarget, p)}
										>
											{p.replies ? count(p.replies) : "Reply"}
											{notices.some((n) => n.root === p.id && n.reply > 0) ? " · Unread" : ""}
										</button>
									)}
									{!p.deleted && <PinAction root={p.id} />}
								</Message>
							</Fragment>
						))}
					</ReactionFeed>
				</div>
				<MessageComposer
					label={`Message ${name}`}
					roots={posts.filter((p) => !p.deleted)}
					answered={(post) => {
						if (!root) select(post);
					}}
					send={send}
					sent={() => {
						bottom.current = true;
						feed.current?.scrollTo(0, feed.current.scrollHeight);
					}}
				/>
			</div>
			{root && (
				<Thread
					workspace={workspace}
					name={name}
					linked={linked?.post.id === root.id && linked.replies.length ? linked.replies : undefined}
					resume={resume}
					firstUnread={linked ? undefined : notices.find((n) => n.root === root.id && n.reply > 0)?.reply}
					key={root.id}
					root={root}
					thread={thread}
					reply={reply}
					recent={recent}
					close={() => toggle()}
				/>
			)}
		</div>
	);
}
function count(n: number) {
	return `${n} ${n === 1 ? "reply" : "replies"}`;
}
function Message({ p, children, marked }: { marked?: boolean; p: Post | Reply; children?: React.ReactNode }) {
	return (
		<article
			aria-current={marked || undefined}
			data-id={p.id}
			data-post={"root" in p ? p.root : p.id}
			data-reply={"root" in p ? p.id : 0}
		>
			<span aria-hidden="true" className={s.avatar}>
				{Array.from(p.name)[0]}
			</span>
			<div>
				<b title={`${p.name} · ${"bot" in p ? "Bot" : "Person"}`}>{p.name}</b>
				{"bot" in p && <small> Bot</small>}{" "}
				<time dateTime={new Date(p.at).toISOString()}>{clock.format(p.at)}</time>
				{"bot" in p && p.origin && (
					<div>
						<small>
							{p.origin.kind === "handoff" ? "Handed off from" : "Follow-up to"} @{p.origin.name}
						</small>
					</div>
				)}
				{p.revision && !p.deleted ? <small> · edited</small> : null}
				<div className={s.text}>
					<MessageText text={p.text} mentions={p.mentions} />
				</div>
				{p.deleted ? (
					children
				) : (
					<>
						{p.attachment && (
							<Download target={{ kind: "root" in p ? "reply" : "post", id: p.id }} attachment={p.attachment} />
						)}
						<DocumentLinks text={p.text} />
						<Reactions message={p}>
							{children}
							<EditAction key={p.revision ?? 0} message={p} />
						</Reactions>
					</>
				)}
			</div>
		</article>
	);
}
type ThreadProps = {
	workspace: WorkspaceId;
	name: string;
	linked?: readonly Reply[];
	firstUnread: number | undefined;
	resume: Address | undefined;
	root: Post;
	recent: readonly Reply[];
	close: () => void;
	thread: (args: { root: number; before: number }, ctx: Context) => Promise<readonly Reply[]>;
	reply: ((args: Draft & { root: number }, ctx: Context) => Promise<number>) | undefined;
};
function Thread({ workspace, name, linked, resume, firstUnread, root, recent, thread, reply, close }: ThreadProps) {
	const feed = useRef<HTMLDivElement>(null);
	const Action = useRegistry(ThreadAction);
	const panel = useRef<HTMLElement>(null);
	const bottom = useRef(true);
	const [loaded, setRows] = useState<readonly Reply[]>(linked ?? []);
	const { rows, problem } = useCurrent("reply", loaded);
	const load = useAction();
	const [target, setTarget] = useState(linked?.at(-1)?.id ?? firstUnread);
	const error = useReadVisible(feed, rows, !!target);
	const anchor = useRef<{ node: Element; top: number } | null>(null);
	async function earlier(before: number) {
		const result = await load.overlap(async (ctx) => {
			let page = await thread({ root: root.id, before }, ctx);
			const pages = [page];
			while (target && page[0] && page[0].position > 1 && page[0].id > target) {
				const older = await thread({ root: root.id, before: page[0].id }, ctx);
				if (!older.length) break;
				page = older;
				pages.push(page);
			}
			return pages.reverse().flat();
		});
		if (result.kind !== "done") return;
		if (before !== Number.MAX_SAFE_INTEGER) {
			const node = feed.current?.querySelectorAll("article")[1];
			if (node) anchor.current = { node, top: node.getBoundingClientRect().top };
		}
		setRows((old) => mergeReplies(old, result.value));
	}
	useLayoutEffect(() => {
		const el = panel.current;
		(el?.querySelector<HTMLElement>('[contenteditable="true"]') ?? el?.querySelector("button"))?.focus({
			preventScroll: true,
		});
	}, []);
	// A desktop notification can target the thread already open. Keep its draft.
	useLayoutEffect(() => {
		if (resume) setTarget(resume.reply);
	}, [resume]);
	const last = useRef<number | undefined>(undefined);
	// biome-ignore lint/correctness/useExhaustiveDependencies: load once on open and resync after missed live replies.
	useLayoutEffect(() => {
		if (linked) return;
		if (last.current === undefined || missedReplies(last.current, recent)) void earlier(Number.MAX_SAFE_INTEGER);
		last.current = recent.at(-1)?.id ?? 0;
		setRows((old) =>
			mergeReplies(
				old,
				recent.filter((r) => r.root === root.id),
			),
		);
	}, [recent, root.id]);
	function end() {
		bottom.current = true;
		feed.current?.scrollTo(0, feed.current.scrollHeight);
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: follow live replies only at the end
	useLayoutEffect(() => {
		if (target) {
			const node = feed.current?.querySelector<HTMLElement>(`article[data-reply="${target}"]`);
			if (node) {
				bottom.current = false;
				node.scrollIntoView({ block: "start" });
				setTarget(undefined);
			}
			return;
		}
		const saved = anchor.current;
		anchor.current = null;
		if (saved?.node.isConnected && feed.current)
			feed.current.scrollTop += saved.node.getBoundingClientRect().top - saved.top;
		else if (bottom.current) end();
	}, [rows, target]);
	return (
		<section
			ref={panel}
			aria-label="Thread"
			className={t.panel}
			onKeyDown={(e) => {
				if (e.key === "Escape" && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) close();
			}}
		>
			<header>
				<IconButton hierarchy="tertiary" aria-label="Back to conversation" onClick={close}>
					<ArrowBackIcon />
				</IconButton>
				Thread <FollowButton root={root.id} />
				{Action && (
					<Action
						workspace={workspace}
						name={name}
						root={root.id}
						reply={reply ? (args, c) => reply({ ...args, root: root.id }, c) : undefined}
					/>
				)}
			</header>
			<div
				ref={feed}
				className={s.feed}
				role="log"
				aria-label="Replies"
				onScroll={(e) => {
					const el = e.currentTarget;
					bottom.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
				}}
			>
				{error}
				{problem}
				<ReactionFeed items={[root, ...rows]}>
					<Message p={root} />
					<div className={s.day}>
						<b>{count(Math.max(root.replies, rows.at(-1)?.position ?? 0))}</b>
					</div>
					{(load.error || (rows[0]?.position ?? 1) > 1) && (
						<button
							type="button"
							disabled={load.pending}
							onClick={() => {
								bottom.current = false;
								void earlier(load.error ? Number.MAX_SAFE_INTEGER : (rows[0]?.id ?? Number.MAX_SAFE_INTEGER));
							}}
						>
							{load.error ? "Retry" : "Earlier replies"}
						</button>
					)}
					<ErrorLine text={load.error} />
					{rows.map((r) => (
						<Message key={r.id} p={r} marked={linked?.at(-1)?.id === r.id}>
							{reply && !root.deleted && "bot" in r ? (
								<ContinueBot root={root} source={r} replies={rows} answered={end} />
							) : null}
						</Message>
					))}
				</ReactionFeed>
			</div>
			<MessageComposer
				root={root.id}
				label="Reply in thread"
				roots={root.deleted ? [] : [root]}
				replies={rows}
				answered={end}
				send={reply ? (args, ctx) => reply({ ...args, root: root.id }, ctx) : undefined}
				sent={end}
			/>
		</section>
	);
}
function Tile({ onTile }: HomeTileProps) {
	useLayoutEffect(() => {
		onTile({
			title: "Adda",
			path: homePath([], app),
			glyph: {
				columns: 5,
				cells: [
					[0, 1, "cyan"],
					[0, 2, "cyan"],
					[1, 0, "blue"],
					[2, 0, "blue"],
					[3, 0, "blue"],
					[4, 1, "cyan"],
					[4, 2, "cyan"],
					[1, 3, "blue"],
					[2, 3, "blue"],
					[3, 3, "blue"],
					[1, 4, "cyan"],
				],
			},
		});
	}, [onTile]);
	return null;
}
