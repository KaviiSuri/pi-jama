import { Button, Input } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, NotAvailable, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import s from "./adda.module.css";
import { Channel, Space } from "./contract.ts";
import panel from "./conversation-panel.module.css";
import { Direct } from "./dm.ts";

const filter = { under: PI_WORKSPACE, kind: Channel.name, containers: false, makes: "", activity: false };
type Place = { workspace: WorkspaceId; name: string; direct: boolean; label: string };
type Props = { room: (place: Place, back: () => void) => ReactNode };
export function ConversationPicker({ room }: Props) {
	const me = useMe();
	return me?.kind === "person" ? <Picker key={me.person} room={room} /> : null;
}
function Picker({ room }: Props) {
	const channels = useHeld(RolePlaces, filter, ["list"]);
	const spaces = useHeld(RolePlaces, { ...filter, kind: Space.name }, ["list"]);
	const direct = useHeld(Direct, {}, ["rooms"]);
	const [selected, select] = useState<WorkspaceId>();
	const [query, search] = useState("");
	if (channels.kind === "failed") return <ErrorLine text={channels.error} />;
	if (direct.kind === "failed") return <ErrorLine text={direct.error} />;
	if (channels.kind === "loading" || direct.kind === "loading") return null;
	const parents = new Map(spaces.kind === "ready" ? spaces.held.data.list.rows.map((s) => [s.workspace, s.name]) : []);
	const places: Place[] = [];
	if (channels.kind === "ready")
		for (const { workspace, name, path } of channels.held.data.list.rows) {
			const parent = path.findLast((p) => parents.has(p.workspace));
			const space = parent && parents.get(parent.workspace);
			places.push({ workspace, name, direct: false, label: `${space ? `${space} / ` : ""}#${name}` });
		}
	if (direct.kind === "ready")
		for (const { workspace, name } of direct.held.data.rooms)
			places.push({ workspace, name, direct: true, label: `@${name}` });
	// Never fall back to a different conversation after a revocation.
	const current = places.find((p) => p.workspace === selected);
	const matches = places.filter((p) => p.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
	const back = () => select(undefined);
	return (
		<section className={`${s.app} ${panel.panel}`} aria-label="Adda conversations">
			{current ? (
				<main>
					{room(current, back)}
					<footer className={panel.destination} title={current.label}>
						{current.direct ? "Direct message to" : "Shared with"} <strong>{current.label}</strong>
					</footer>
				</main>
			) : (
				<div className={panel.list}>
					{selected && <NotAvailable />}
					<Input
						aria-label="Find a conversation"
						placeholder="Find a conversation"
						value={query}
						onChange={(e) => search(e.target.value)}
					/>
					{!matches.length && (
						<p className={s.note}>
							{places.length ? "No matching conversations." : "No conversations available."}
						</p>
					)}
					{matches.map((p) => (
						<Button hierarchy="tertiary" key={p.workspace} onClick={() => select(p.workspace)}>
							{p.label}
						</Button>
					))}
				</div>
			)}
		</section>
	);
}
