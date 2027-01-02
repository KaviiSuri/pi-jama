import { PI_WORKSPACE, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	ManageDialog,
	NotAvailable,
	useAction,
	useHeld,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import s from "./adda.module.css";
import { Channel, Space } from "./contract.ts";

import { Direct } from "./dm.ts";
import { StartDM } from "./dm-picker.tsx";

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
	person,
	storageKey,
	target,
	room,
}: {
	person: string;
	storageKey: string;
	target: WorkspaceId | undefined;
	room: (channel: Place & { direct?: boolean }, open: () => void) => ReactNode;
}) {
	const direct = useHeld(Direct, {}, ["rooms"]);
	const [context, setContext] = useState<WorkspaceId>();
	const [openedDM, setOpenedDM] = useState(false);
	const spaces = useHeld(RolePlaces, spaceFilter, ["list"]);
	const channels = useHeld(RolePlaces, channelFilter, ["list"]);
	const pi = useWorkspace(PI_WORKSPACE, ["makes"]);
	const [selected, select] = useState(() => (target && target !== PI_WORKSPACE ? target : recall(storageKey)));
	const [drawer, show] = useState(false);
	const [adding, add] = useState(false);
	if (spaces.kind === "failed") return <ErrorLine text={spaces.error} />;
	if (channels.kind === "failed") return <ErrorLine text={channels.error} />;
	if (spaces.kind === "unavailable" || channels.kind === "unavailable") return <NotAvailable />;
	if (spaces.kind !== "ready" || channels.kind !== "ready") return null;
	if (direct.kind === "loading") return null;
	const rooms = direct.kind === "ready" ? direct.held.data.rooms : [];
	const dm = rooms.find((r) => r.workspace === selected);
	const groups = new Map<WorkspaceId, Place & { channels: Place[] }>(
		spaces.held.data.list.rows.map((space) => [space.workspace, { ...space, channels: [] as Place[] }]),
	);
	// Direct channel grants and pre-space channels need no role on a parent.
	const loose = { workspace: PI_WORKSPACE, name: "Shared channels", channels: [] as Place[] };
	for (const channel of channels.held.data.list.rows) {
		const parent = channel.path.findLast((p) => groups.has(p.workspace));
		(parent ? groups.get(parent.workspace) : loose)?.channels.push(channel);
	}
	if (loose.channels.length) groups.set(PI_WORKSPACE, loose);
	const all = [...groups.values()];
	const matching = all.find((g) => g.workspace === selected || g.channels.some((c) => c.workspace === selected));
	const denied = !dm && !matching && (openedDM || (target && target !== PI_WORKSPACE && target === selected));
	const current = matching ?? all.find((g) => g.workspace === context) ?? all.find((g) => g.channels.length) ?? all[0];
	const channel = dm
		? { ...dm, direct: true }
		: denied
			? undefined
			: (current?.channels.find((c) => c.workspace === selected) ?? current?.channels[0]);
	const scope = (!dm && channel?.workspace) || current?.workspace || current?.channels[0]?.workspace;
	const canCreate = pi.kind === "ready" && pi.held.data.makes?.includes(Space.name) && pi.held.can.make;
	function message(id: WorkspaceId) {
		setContext(current?.workspace);
		go(id, true);
	}
	function go(id: WorkspaceId, isDM = false) {
		setOpenedDM(isDM);
		select(id);
		remember(storageKey, id);
		add(false);
		show(false);
	}
	return (
		<div className={s.app} data-open={drawer || !channel}>
			<nav aria-label="Workspace navigation">
				<div className={s.rail}>
					{all.map((group) => (
						<button
							key={group.workspace}
							type="button"
							aria-label={group.name}
							title={group.name}
							aria-current={group === current}
							onClick={() => {
								const last = recall(`${storageKey}:${group.workspace}`);
								go(group.channels.find((c) => c.workspace === last)?.workspace ?? group.workspace);
							}}
						>
							{Array.from(group.name)[0]}
						</button>
					))}
					{canCreate && (
						<button
							type="button"
							aria-label="New space"
							title="New space"
							aria-expanded={adding || !current}
							onClick={() => add(!adding)}
						>
							+
						</button>
					)}
					<span title={person}>{Array.from(person)[0]}</span>
				</div>
				<div className={s.side}>
					<header>
						<h1 title={current?.name}>{current?.name ?? "Adda"}</h1>
					</header>
					<div className={s.links}>
						{denied && <p>This destination is unavailable. Choose another channel.</p>}
						{canCreate && (adding || !current) && <Create parent={PI_WORKSPACE} space onCreate={go} />}
						{current ? (
							<Sidebar
								key={current.workspace}
								group={current}
								active={channel?.workspace}
								choose={(id) => {
									remember(`${storageKey}:${current.workspace}`, id);
									go(id);
								}}
							/>
						) : (
							!canCreate && !rooms.length && <p>No channels shared with you.</p>
						)}
						{(current || rooms.length > 0) && <h2>Direct messages</h2>}
						{rooms.map((r) => (
							<button
								key={r.workspace}
								type="button"
								title={r.peer}
								aria-current={r === dm}
								onClick={() => message(r.workspace)}
							>
								@ {r.name}
							</button>
						))}
						{scope && <StartDM key={scope} scope={scope} choose={message} />}
						{direct.kind === "failed" && <ErrorLine text={direct.error} />}
					</div>
					<footer>{person}</footer>
				</div>
			</nav>
			{drawer && channel && (
				<button type="button" className={s.shade} aria-label="Close channels" onClick={() => show(false)} />
			)}
			<main>
				{channel ? (
					room(channel, () => show(true))
				) : (
					<div className={s.empty}>Choose a channel to start talking.</div>
				)}
			</main>
		</div>
	);
}
function Sidebar({
	group,
	active,
	choose,
}: {
	group: Place & { channels: Place[] };
	active: WorkspaceId | undefined;
	choose: (id: WorkspaceId) => void;
}) {
	const space = useWorkspace(group.workspace, ["makes"]);
	const [sharing, share] = useState(false);
	const held = group.workspace !== PI_WORKSPACE && space.kind === "ready" ? space.held : undefined;
	return (
		<>
			{held?.can.share && (
				<>
					<button type="button" onClick={() => share(true)}>
						Invite & manage access
					</button>
					{sharing && <ManageDialog workspace={group.workspace} onClose={() => share(false)} />}
				</>
			)}
			<h2>Channels</h2>
			{group.channels.map((c) => (
				<button
					key={c.workspace}
					type="button"
					aria-current={active === c.workspace}
					onClick={() => choose(c.workspace)}
				>
					# {c.name}
				</button>
			))}
			{!group.channels.length && <p>No channels yet.</p>}
			{held?.data.makes?.includes(Channel.name) && held.can.make && (
				<Create parent={group.workspace} space={false} onCreate={choose} />
			)}
		</>
	);
}
function Create({
	parent,
	space,
	onCreate,
}: {
	parent: WorkspaceId;
	space: boolean;
	onCreate: (id: WorkspaceId) => void;
}) {
	const [name, rename] = useState("");
	const action = useAction();
	const place = useWorkspace(parent, []);
	const make = place.kind === "ready" && place.held.can.make;
	if (!make) return null;
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				if (!name.trim() || action.pending) return;
				const result = await action.run((ctx) =>
					make.makeWorkspace({ kind: space ? Space.name : Channel.name, name: name.trim(), input: {} }, ctx),
				);
				if (result.kind === "done") {
					rename("");
					onCreate(result.value.workspace);
				}
			}}
		>
			<input
				aria-label={space ? "Space name" : "Channel name"}
				placeholder={space ? "New space" : "New channel"}
				value={name}
				maxLength={60}
				onChange={(e) => rename(e.target.value)}
			/>
			<button
				type="submit"
				disabled={!name.trim() || action.pending}
				aria-label={space ? "Create space" : "Create channel"}
			>
				+
			</button>
			<ErrorLine text={action.error} />
		</form>
	);
}
