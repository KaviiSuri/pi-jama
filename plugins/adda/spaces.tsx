import {
	Button,
	Drawer,
	EmptyState,
	IconButton,
	Input,
	Menu,
	SideNavigation as Nav,
	ProjectSwitcher,
	Sidebar,
} from "@earendil-works/elanor-react";
import { type PersonId, PI_WORKSPACE, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ChatBubbleIcon,
	CheckIcon,
	CloseIcon,
	ErrorLine,
	FolderIcon,
	ManageDialog,
	NotAvailable,
	PersonAddIcon,
	PersonIcon,
	SearchIcon,
	SheetFrame,
	useAction,
	useComponent,
	useHeld,
	useLinks,
	useNarrowViewport,
	usePopup,
	useSheet,
	useWorkspace,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import s from "./adda.module.css";
import { app, Channel, Space } from "./contract.ts";
import { DiscussionOverview } from "./contract.web.ts";
import { Direct } from "./dm.ts";
import { StartDM } from "./dm-picker.tsx";
import { SearchSheet } from "./search-view.tsx";

const places = { under: PI_WORKSPACE, containers: false, makes: "", activity: false };
const channelFilter = { ...places, kind: Channel.name };
const spaceFilter = { ...places, kind: Space.name };
type Place = { workspace: WorkspaceId; name: string };

// Only ids are remembered. Neither storage nor an incoming link grants access.
function recall(key: string) {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}
function remember(key: string, id: WorkspaceId) {
	try {
		localStorage.setItem(key, id);
	} catch {
		/* Navigation still works without storage. */
	}
}
export function Spaces({
	linked,
	storageKey,
	target,
	room,
}: {
	linked: boolean;
	storageKey: string;
	target: WorkspaceId | undefined;
	room: (channel: Place & { direct?: boolean; peer?: PersonId }, open: () => void) => ReactNode;
}) {
	const links = useLinks();
	const direct = useHeld(Direct, {}, ["rooms"]);
	const [context, setContext] = useState<WorkspaceId>();
	const [openedDM, setOpenedDM] = useState(false);
	const spaces = useHeld(RolePlaces, spaceFilter, ["list"]);
	const channels = useHeld(RolePlaces, channelFilter, ["list"]);
	const pi = useWorkspace(PI_WORKSPACE, ["makes"]);
	const [selected, select] = useState(() =>
		linked || (target && target !== PI_WORKSPACE) ? target : recall(storageKey),
	);
	const narrow = useNarrowViewport();
	const search = useSheet();
	const Overview = useComponent(DiscussionOverview);
	const overview = useSheet();
	const drawer = useSheet();
	const create = useSheet();
	const [sharing, share] = useState<WorkspaceId>();
	useEffect(() => {
		if (!narrow && drawer.isOpen("channels")) drawer.close();
	}, [narrow, drawer]);
	const available = spaces.kind === "ready" ? spaces.held.data.list.rows : [];
	const listed = channels.kind === "ready" ? channels.held.data.list.rows : [];
	const rooms = direct.kind === "ready" ? direct.held.data.rooms : [];
	const dm = rooms.find((r) => r.workspace === selected);
	const groups = new Map<WorkspaceId, Place & { channels: Place[] }>(
		available.map((space) => [space.workspace, { ...space, channels: [] as Place[] }]),
	);
	// Direct channel grants and pre-space channels need no role on a parent.
	const loose = { workspace: PI_WORKSPACE, name: "Shared channels", channels: [] as Place[] };
	for (const channel of listed) {
		const parent = channel.path.findLast((p) => groups.has(p.workspace));
		(parent ? groups.get(parent.workspace) : loose)?.channels.push(channel);
	}
	if (loose.channels.length) groups.set(PI_WORKSPACE, loose);
	const all = [...groups.values()];
	const matching = all.find((g) => g.workspace === selected || g.channels.some((c) => c.workspace === selected));
	const denied =
		(linked && !dm && !listed.some((r) => r.workspace === selected)) ||
		(!dm && !matching && (openedDM || (target && target !== PI_WORKSPACE && target === selected)));
	const current = matching ?? all.find((g) => g.workspace === context) ?? all.find((g) => g.channels.length) ?? all[0];
	const channel = dm
		? { ...dm, direct: true }
		: denied
			? undefined
			: (current?.channels.find((c) => c.workspace === selected) ?? current?.channels[0]);
	const scope = (!dm && channel?.workspace) || current?.workspace || current?.channels[0]?.workspace;
	const space = useWorkspace(current?.workspace ?? PI_WORKSPACE, ["makes"]);
	if (spaces.kind === "failed") return <ErrorLine text={spaces.error} />;
	if (channels.kind === "failed") return <ErrorLine text={channels.error} />;
	if (spaces.kind === "unavailable" || channels.kind === "unavailable") return <NotAvailable />;
	if (spaces.kind !== "ready" || channels.kind !== "ready" || direct.kind === "loading") return null;
	const held = current?.workspace && space.kind === "ready" ? space.held : undefined;
	const canChannel = held?.data.makes?.includes(Channel.name) && held.can.make;
	const canCreate = pi.kind === "ready" && pi.held.data.makes?.includes(Space.name) && pi.held.can.make;
	function message(id: WorkspaceId) {
		setContext(current?.workspace);
		go(id, true);
	}
	function go(id: WorkspaceId, isDM = false) {
		if (linked) {
			links.open({ kind: "workspace", workspace: id }, { kind: "app", app });
			return;
		}
		setOpenedDM(isDM);
		select(id);
		remember(storageKey, id);
		create.close();
		drawer.close();
		share(undefined);
	}
	function choose(id: WorkspaceId) {
		remember(`${storageKey}:${current?.workspace}`, id);
		go(id);
	}
	const newSpace = () => create.open("space");
	const newChannel = () => create.open("channel");
	const destinations = () => [
		...listed.map((r) => ({ workspace: r.workspace, name: `#${r.name}` })),
		...rooms.map((r) => ({ workspace: r.workspace, name: `@${r.name}` })),
	];
	const navigation = (
		<Nav.Root className={s.navigation} aria-label="Workspace navigation">
			<div className={s.top}>
				{current ? (
					<Switcher
						spaces={all}
						active={current}
						add={canCreate ? newSpace : undefined}
						select={(id) => {
							const last = recall(`${storageKey}:${id}`);
							go(groups.get(id)?.channels.find((c) => c.workspace === last)?.workspace ?? id);
						}}
					/>
				) : (
					<strong>Adda</strong>
				)}
				{held?.can.share && (
					<IconButton
						density="compact"
						hierarchy="tertiary"
						aria-label="Invite & manage access"
						title="Invite & manage access"
						onClick={() => share(current?.workspace)}
					>
						<PersonAddIcon />
					</IconButton>
				)}
				{narrow && channel && (
					<IconButton hierarchy="tertiary" aria-label="Close channels" onClick={drawer.close}>
						<CloseIcon />
					</IconButton>
				)}
			</div>
			{(listed.length > 0 || rooms.length > 0) && (
				<Button
					hierarchy="tertiary"
					iconStart={<SearchIcon />}
					onClick={() => {
						drawer.close();
						search.open("search");
					}}
				>
					Search messages
				</Button>
			)}
			{Overview && (
				<Button
					hierarchy="tertiary"
					iconStart={<ViewColumn2Icon />}
					onClick={() => {
						drawer.close();
						overview.open("board");
					}}
				>
					Shared board
				</Button>
			)}
			{denied && <p className={s.note}>This destination is unavailable. Choose another conversation.</p>}
			{!current && canCreate && (channel || rooms.length > 0) && (
				<Button hierarchy="secondary" iconStart={<AddIcon />} onClick={newSpace}>
					New space
				</Button>
			)}
			{current && (
				<Nav.Group>
					<div className={s.label}>
						<Nav.GroupLabel>Channels</Nav.GroupLabel>
						{canChannel && (narrow || channel) && (
							<IconButton
								hierarchy="tertiary"
								density="compact"
								aria-label="New channel"
								title="New channel"
								onClick={newChannel}
							>
								<AddIcon />
							</IconButton>
						)}
					</div>
					<Links places={current.channels} selected={channel?.workspace} direct={false} choose={choose} />
					{!current.channels.length && <p className={s.note}>No channels yet.</p>}
				</Nav.Group>
			)}
			{(current || rooms.length > 0) && (
				<Nav.Group>
					<div className={s.label}>
						<Nav.GroupLabel>Direct messages</Nav.GroupLabel>
						{scope && <StartDM key={scope} scope={scope} choose={message} />}
					</div>
					<Links places={rooms} selected={dm?.workspace} direct choose={message} />
					{!rooms.length && <p className={s.note}>Start a private conversation with someone here.</p>}
				</Nav.Group>
			)}
			{direct.kind === "failed" && <ErrorLine text={direct.error} />}
		</Nav.Root>
	);
	const description = denied
		? "Choose a conversation you have access to."
		: current
			? canChannel
				? "Create the first channel in this space."
				: "No channels have been shared here yet."
			: canCreate
				? "Create a space to bring people and channels together."
				: "Ask someone to invite you to a space or channel.";
	const empty = (
		<EmptyState.Root className={s.welcome}>
			<EmptyState.Illustration>
				<ChatBubbleIcon />
			</EmptyState.Illustration>
			<EmptyState.Body>
				<EmptyState.Copy>
					<EmptyState.Title level={2}>
						{denied ? "Conversation unavailable" : current ? current.name : "Welcome to Adda"}
					</EmptyState.Title>
					<EmptyState.Description>{description}</EmptyState.Description>
				</EmptyState.Copy>
				{!denied && (canChannel || (!current && canCreate)) && (
					<EmptyState.Actions>
						<Button iconStart={<AddIcon />} onClick={canChannel ? newChannel : newSpace}>
							{canChannel ? "New channel" : "New space"}
						</Button>
					</EmptyState.Actions>
				)}
			</EmptyState.Body>
		</EmptyState.Root>
	);
	return (
		<div className={s.app}>
			{!narrow && (
				<Sidebar.Root className={s.sidebar} render={<aside />}>
					<Sidebar.Content>{navigation}</Sidebar.Content>
				</Sidebar.Root>
			)}
			<main>
				{channel
					? room(channel, () => drawer.open("channels"))
					: narrow && (current || rooms.length > 0)
						? navigation
						: empty}
			</main>
			{narrow && channel && (
				<Drawer.Root
					open={drawer.isOpen("channels")}
					onOpenChange={(open) => {
						if (!open) drawer.close();
					}}
					swipeDirection="left"
				>
					<Drawer.Portal>
						<Drawer.Backdrop />
						<Drawer.Viewport>
							<Drawer.Popup className={s.drawer}>
								<Drawer.Title className={s.sr}>Channels</Drawer.Title>
								{navigation}
							</Drawer.Popup>
						</Drawer.Viewport>
					</Drawer.Portal>
				</Drawer.Root>
			)}
			{search.isOpen("search") && <SearchSheet close={search.close} rooms={destinations()} />}
			{Overview && overview.isOpen("board") && <Overview close={overview.close} rooms={destinations()} />}
			{current && sharing === current.workspace && held?.can.share && (
				<ManageDialog workspace={current.workspace} onClose={() => share(undefined)} />
			)}
			{create.isOpen("space") && canCreate && (
				<Create parent={PI_WORKSPACE} space onCreate={(id) => go(id)} close={create.close} />
			)}
			{create.isOpen("channel") && current && canChannel && (
				<Create parent={current.workspace} space={false} onCreate={choose} close={create.close} />
			)}
		</div>
	);
}
function Links({
	places,
	selected,
	direct,
	choose,
}: {
	places: Place[];
	selected: WorkspaceId | undefined;
	direct: boolean;
	choose: (id: WorkspaceId) => void;
}) {
	const links = useLinks();
	if (!places.length) return null;
	return (
		<Nav.List>
			{places.map(({ workspace, name }) => (
				<Nav.Item key={workspace}>
					<Nav.Link
						active={selected === workspace}
						href={links.href({ kind: "workspace", workspace }, { kind: "app", app })}
						iconStart={
							direct ? (
								<PersonIcon />
							) : (
								<span aria-hidden="true" className={s.hash}>
									#
								</span>
							)
						}
						onClick={(event) => {
							if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
							event.preventDefault();
							choose(workspace);
						}}
					>
						{name}
					</Nav.Link>
				</Nav.Item>
			))}
		</Nav.List>
	);
}
function Switcher({
	spaces,
	active,
	add,
	select,
}: {
	spaces: Place[];
	active: Place;
	add: (() => void) | undefined;
	select: (id: WorkspaceId) => void;
}) {
	const popup = usePopup();
	return (
		<ProjectSwitcher.Root {...popup}>
			<ProjectSwitcher.Trigger className={s.switcher} title="Switch space">
				{active.name}
			</ProjectSwitcher.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup>
						<Menu.Group>
							<Menu.GroupLabel>Spaces</Menu.GroupLabel>
							{spaces.map((place) => (
								<Menu.Item
									key={place.workspace}
									icon={place === active ? <CheckIcon /> : <FolderIcon />}
									onClick={() => select(place.workspace)}
									closeOnClick
								>
									{place.name}
								</Menu.Item>
							))}
						</Menu.Group>
						{add && (
							<>
								<Menu.Separator />
								<Menu.Item icon={<AddIcon />} onClick={add} closeOnClick>
									New space
								</Menu.Item>
							</>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</ProjectSwitcher.Root>
	);
}
function Create({
	parent,
	space,
	onCreate,
	close,
}: {
	parent: WorkspaceId;
	space: boolean;
	onCreate: (id: WorkspaceId) => void;
	close: () => void;
}) {
	const [name, rename] = useState("");
	const action = useAction();
	const place = useWorkspace(parent, []);
	const make = place.kind === "ready" && place.held.can.make;
	return (
		<SheetFrame title={space ? "New space" : "New channel"} onClose={close}>
			<form
				className={s.create}
				onSubmit={async (e) => {
					e.preventDefault();
					if (!name.trim() || action.pending || !make) return;
					const result = await action.run((ctx) =>
						make.makeWorkspace({ kind: space ? Space.name : Channel.name, name: name.trim(), input: {} }, ctx),
					);
					if (result.kind === "done") onCreate(result.value.workspace);
				}}
			>
				<Input
					aria-label={space ? "Space name" : "Channel name"}
					placeholder={space ? "Space name" : "Channel name"}
					value={name}
					maxLength={60}
					onChange={(e) => rename(e.target.value)}
				/>
				<ErrorLine text={action.error} />
				<Button type="submit" disabled={!make || !name.trim()} pending={action.pending}>
					{space ? "Create space" : "Create channel"}
				</Button>
			</form>
		</SheetFrame>
	);
}
