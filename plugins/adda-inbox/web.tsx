import { Button } from "@earendil-works/elanor-react";
import { arr, defineFacet, idOf, PI_WORKSPACE, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	PageConnection,
	plugin,
	useHeld,
	useLinks,
	useMe,
	usePageSlot,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { app, Channel, Log } from "../adda/contract.ts";
import { useDirectRooms } from "../adda/direct-rooms.ts";
import { DM } from "../adda/dm.ts";
import { GroupDM } from "../adda/group.ts";
import { messageRoute } from "../adda/message-route.ts";
import { Address, type Notice } from "../adda/unread.ts";
import { QuietSections } from "../inbox/quiet.ts";
import s from "./quiet.module.css";
import { reason, type Thread, threads } from "./threads.ts";

const Later = plugin("kavii.adda-inbox").pageSlot<readonly Address[]>("later", {
	initial: [],
	stored: { version: 1, schema: arr(Address) },
});
const channels = { under: PI_WORKSPACE, kind: Channel.name, containers: false, makes: "", activity: false };
export default defineFacet((_, self) => self.contribute(QuietSections, { id: "kavii.adda-inbox", component: Updates }));
function Updates() {
	const me = useMe();
	const online = useRegistry(PageConnection) === "connected";
	return online && me?.kind === "person" ? <Rooms key={me.person} person={me.person} /> : null;
}
function Rooms({ person }: { person: string }) {
	const places = useHeld(RolePlaces, channels, ["list"]);
	const direct = useDirectRooms();
	return (
		<>
			{places.kind === "ready" &&
				places.held.data.list.rows.map(({ workspace, name }) => (
					<Room key={workspace} person={person} workspace={workspace} expected={Channel.name} label={`#${name}`} />
				))}
			{direct.rooms.map(({ workspace, name, peer }) => (
				<Room
					key={workspace}
					person={person}
					workspace={workspace}
					expected={peer ? DM.name : GroupDM.name}
					label={peer ? `DM · ${name}` : name}
				/>
			))}
		</>
	);
}
type Props = { person: string; workspace: WorkspaceId; label: string };
function Room({
	expected,
	...props
}: Props & { expected: typeof Channel.name | typeof DM.name | typeof GroupDM.name }) {
	const place = useWorkspace(props.workspace, ["info"]);
	if (place.kind !== "ready" || place.held.data.info.kind !== expected) return null;
	return <Pending {...props} />;
}
function Pending(props: Props) {
	const { workspace } = props;
	const list = useThings(workspace, { kind: Log, from: "here" });
	const row = list.kind === "ready" ? list.rows.find((r) => r.fixed) : undefined;
	const log = useThing(Log, workspace, row && idOf(Log, row), ["unread"]);
	if (!row || log.kind !== "ready" || !log.held.can.read) return null;
	const { unread: notices } = log.held.data;
	return notices?.length ? <Section {...props} notices={notices} /> : null;
}
function Section({ workspace, person, label, notices }: Props & { notices: readonly Notice[] }) {
	const links = useLinks();
	const [later, save] = usePageSlot(Later, `${person}:${workspace}`);
	const { rows, partial, deferred, active } = threads(notices, later);
	function render(thread: Thread, restore: boolean) {
		const { root, first, last } = thread;
		const target = { kind: "workspace" as const, workspace };
		const dest = { kind: "app" as const, app, piece: messageRoute.format({ root, reply: first }) };
		return (
			<div className={s.row} key={root}>
				<a
					href={links.href(target, dest)}
					onClick={(e) => {
						if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
						e.preventDefault();
						links.open(target, dest);
					}}
				>
					<strong>Thread {root}</strong>
					<span>{reason(thread)}</span>
				</a>
				<Button
					aria-label={`${restore ? "Restore" : "Later"} · ${label} · Thread ${root}`}
					hierarchy="tertiary"
					density="compact"
					onClick={() => {
						const keep = later.filter((a) => a.root !== root && (partial || rows.some((r) => r.root === a.root)));
						save(restore ? keep : [...keep, { root, reply: last }]);
					}}
				>
					{restore ? "Restore" : "Later"}
				</Button>
			</div>
		);
	}
	return (
		<section className={s.section} aria-label={`Adda · ${label}`}>
			<h3>Adda · {label}</h3>
			{partial && <small>Partial counts. Read updates in Adda to see more.</small>}
			{active.map((row) => render(row, false))}
			{deferred.length > 0 && (
				<details>
					<summary>Later</summary>
					{deferred.map((row) => render(row, true))}
				</details>
			)}
		</section>
	);
}
