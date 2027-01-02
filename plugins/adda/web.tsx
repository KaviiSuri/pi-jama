import type { Context } from "@earendil-works/pi-roam/v1";
import {
	defineFacet,
	idOf,
	PI_WORKSPACE,
	RolePlaces,
	Translations,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	ArrowUpwardIcon,
	appView,
	ChatBubbleIcon,
	ErrorLine,
	homePath,
	ManageDialog,
	MenuIcon,
	NotAvailable,
	thingPage,
	useAction,
	useHeld,
	useMe,
	useThing,
	useThings,
	useWorkspace,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { type HomeTileProps, homePart } from "@earendil-works/pi-roam/v1/web/home";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import s from "./adda.module.css";
import { adda, app, Channel, Log, messages, type Post } from "./contract.ts";
import { advance, prepend } from "./timeline.ts";
export default defineFacet((_, self) => {
	homePart(self, { slot: "tile", part: adda.id("tile"), component: Tile });
	self.contribute(Translations, messages.translations);
	appView(self, { id: app, title: messages.message("app"), icon: ChatBubbleIcon, component: Adda });
	workspacePage(self, Channel, { title: messages.message("channel"), icon: ChatBubbleIcon });
	thingPage(self, Log, {
		title: messages.message("chat"),
		icon: ChatBubbleIcon,
		views: [],
		face: { share: false, manage: [] },
	});
});
const filter = { under: PI_WORKSPACE, kind: Channel.name, containers: false, makes: "", activity: false };
function Adda({ path }: AppProps) {
	const places = useHeld(RolePlaces, filter, ["list"]);
	const pi = useWorkspace(PI_WORKSPACE, ["info", "makes"]);
	const me = useMe();
	const create = useAction();
	const [selected, select] = useState(path.at(-1)?.workspace);
	const [drawer, show] = useState(false);
	const [name, rename] = useState("");
	if (places.kind === "failed") return <ErrorLine text={places.error} />;
	if (places.kind === "unavailable") return <NotAvailable />;
	if (places.kind !== "ready") return null;
	const channels = places.held.data.list.rows;
	const channel = channels.find((c) => c.workspace === selected) ?? channels[0];
	const make = pi.kind === "ready" && pi.held.data.makes?.includes(Channel.name) ? pi.held.can.make : undefined;
	const person = me?.kind === "person" ? me.name : "";
	return (
		<div className={s.app} data-open={drawer || !channel}>
			<nav aria-label="Adda">
				<div className={s.rail}>
					<strong title="Adda">A</strong>
					<span title={person}>{person.slice(0, 1)}</span>
				</div>
				<div className={s.side}>
					<header>Adda</header>
					<div className={s.links}>
						<h2>Channels</h2>
						{channels.map((c) => (
							<button
								type="button"
								key={c.workspace}
								aria-current={c === channel}
								onClick={() => {
									select(c.workspace);
									show(false);
								}}
							>
								# {c.name}
							</button>
						))}
						{make && (
							<form
								onSubmit={async (e) => {
									e.preventDefault();
									if (!name.trim()) return;
									const result = await create.run((ctx) =>
										make.makeWorkspace({ kind: Channel.name, name: name.trim(), input: {} }, ctx),
									);
									if (result.kind === "done") {
										select(result.value.workspace);
										rename("");
										show(false);
									}
								}}
							>
								<input
									aria-label="Channel name"
									placeholder="New channel"
									value={name}
									maxLength={60}
									onChange={(e) => rename(e.target.value)}
								/>
								<button type="submit" disabled={!name.trim() || create.pending} aria-label="Create channel">
									+
								</button>
							</form>
						)}
						<ErrorLine text={create.error} />
						{!channel && <p>{make ? "Create your first channel above." : "No channels shared with you."}</p>}
					</div>
					<footer>{person}</footer>
				</div>
			</nav>
			{drawer && channel && (
				<button type="button" className={s.shade} aria-label="Close channels" onClick={() => show(false)} />
			)}
			<main>
				{channel ? (
					<Room
						key={channel.workspace}
						workspace={channel.workspace}
						name={channel.name}
						open={() => show(true)}
					/>
				) : (
					<div className={s.empty}>Choose a channel to start talking.</div>
				)}
			</main>
		</div>
	);
}
function Room({ workspace, name, open }: { workspace: WorkspaceId; name: string; open: () => void }) {
	const list = useThings(workspace, { kind: Log, from: "here" });
	const row = list.kind === "ready" ? list.rows.find((r) => r.fixed) : undefined;
	const log = useThing(Log, workspace, row && idOf(Log, row), ["latest"]);
	const place = useWorkspace(workspace, []);
	const [sharing, share] = useState(false);
	const canShare = place.kind === "ready" && place.held.can.share;
	return (
		<>
			<header>
				<button type="button" className={s.menu} aria-label="Channels" onClick={open}>
					<MenuIcon />
				</button>
				<h1># {name}</h1>
				{canShare && (
					<button type="button" onClick={() => share(true)}>
						Share
					</button>
				)}
			</header>
			{sharing && canShare && <ManageDialog workspace={workspace} onClose={() => share(false)} />}
			{log.kind === "ready" && log.held.can.read && log.held.data.latest ? (
				<Timeline
					latest={log.held.data.latest}
					name={name}
					older={log.held.can.read.older}
					send={log.held.can.write?.send}
				/>
			) : log.kind === "loading" && (!row ? list.kind === "loading" : true) ? null : (
				<NotAvailable />
			)}
		</>
	);
}
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
function Timeline({
	latest,
	older,
	send,
	name,
}: {
	latest: readonly Post[];
	older: (args: { before: number }, ctx: Context) => Promise<readonly Post[]>;
	send: ((args: { request: string; text: string }, ctx: Context) => Promise<number>) | undefined;
	name: string;
}) {
	const feed = useRef<HTMLDivElement>(null);
	const bottom = useRef(true);
	const [posts, setPosts] = useState(latest);
	const anchor = useRef<{ node: Element; top: number } | null>(null);
	useLayoutEffect(() => {
		setPosts((current) => advance(current, latest));
	}, [latest]);
	const load = useAction();
	const submit = useAction();
	const [draft, edit] = useState("");
	const request = useRef("");

	const first = posts[0]?.id;
	// biome-ignore lint/correctness/useExhaustiveDependencies: restore the viewport after a page or new post changes the DOM.
	useLayoutEffect(() => {
		const el = feed.current;
		const saved = anchor.current;
		anchor.current = null;
		if (!el) return;
		if (saved?.node.isConnected) el.scrollTop += saved.node.getBoundingClientRect().top - saved.top;
		else if (bottom.current) el.scrollTop = el.scrollHeight;
	}, [posts]);
	async function earlier() {
		if (!first) return;
		const result = await load.run((ctx) => older({ before: first }, ctx));
		if (result.kind !== "done") return;
		const node = feed.current?.querySelector("article");
		if (node) {
			anchor.current = { node, top: node.getBoundingClientRect().top };
			bottom.current = false;
		}
		setPosts((current) => prepend(current, result.value));
	}
	async function post() {
		if (submit.pending || !send || !draft.trim()) return;
		request.current ||= uuidv7();
		const result = await submit.run((ctx) => send({ text: draft, request: request.current }, ctx));
		if (result.kind === "done") {
			request.current = "";
			edit("");
			bottom.current = true;
			feed.current?.scrollTo(0, feed.current.scrollHeight);
		}
	}
	return (
		<>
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
				<ErrorLine text={load.error} />
				{!first && <div className={s.empty}>Start the conversation in #{name}.</div>}
				{posts.map((p, i) => (
					<Fragment key={p.id}>
						{(!i || date.format(posts[i - 1]!.at) !== date.format(p.at)) && (
							<div className={s.day}>
								<b>{date.format(p.at)}</b>
							</div>
						)}
						<article>
							<span
								aria-hidden="true"
								className={s.avatar}
								data-color={p.person.charCodeAt(p.person.length - 1) % 3}
							>
								{p.name.slice(0, 1)}
							</span>
							<div>
								<b title={p.person}>{p.name}</b>{" "}
								<time dateTime={new Date(p.at).toISOString()}>{clock.format(p.at)}</time>
								<div className={s.text}>{p.text}</div>
							</div>
						</article>
					</Fragment>
				))}
			</div>
			{send ? (
				<form
					className={s.compose}
					onSubmit={(e) => {
						e.preventDefault();
						void post();
					}}
				>
					<textarea
						aria-label={`Message #${name}`}
						placeholder={`Message #${name}`}
						maxLength={4000}
						value={draft}
						readOnly={submit.pending}
						onChange={(e) => {
							request.current = "";
							edit(e.target.value);
						}}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
								e.preventDefault();
								if (!e.repeat) void post();
							}
						}}
					/>
					<footer>
						<ErrorLine text={submit.error} />
						<button type="submit" aria-label="Send" disabled={!draft.trim() || submit.pending}>
							<ArrowUpwardIcon />
						</button>
					</footer>
				</form>
			) : (
				<footer>Read only</footer>
			)}
		</>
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
