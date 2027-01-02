import { Chip } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { PageConnection, SheetFrame, useHeld, useMe, useRegistry, useSheet } from "@earendil-works/pi-roam/v1/web";
import s from "./presence.module.css";
import { ChannelPresence } from "./presence.ts";

export function Online({ workspace }: { workspace: WorkspaceId }) {
	const connection = useRegistry(PageConnection);
	const presence = useHeld(ChannelPresence, { workspace }, ["people"]);
	const sheet = useSheet();
	const me = useMe();
	if (connection !== "connected" || presence.kind !== "ready" || me?.kind !== "person") return null;
	const people = presence.held.data.people;
	if (!people.length) return null;
	return (
		<>
			<Chip.Root
				render={
					<button
						type="button"
						onClick={() => sheet.open("online")}
						aria-label={`${people.length} online in this channel`}
					/>
				}
			>
				<span className={s.dot} aria-hidden="true" />
				{people.length} online
			</Chip.Root>
			{sheet.isOpen("online") && (
				<SheetFrame title="Online in this channel" onClose={sheet.close}>
					<ul className={s.people}>
						{people.map(({ person, name }) => (
							<li key={person}>
								<span aria-hidden="true" className={s.dot} />
								{name}
								{person === me.person ? " (you)" : ""}
							</li>
						))}
					</ul>
				</SheetFrame>
			)}
		</>
	);
}
