import { IconButton } from "@earendil-works/elanor-react";
import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	EditSquareIcon,
	ErrorLine,
	Menu,
	PersonIcon,
	useAction,
	useHeld,
	useMe,
	usePeople,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";

import { Direct } from "./dm.ts";
export function StartDM({ scope, choose }: { scope: WorkspaceId; choose: (id: WorkspaceId) => void }) {
	const action = useAction();
	const popup = usePopup();
	const direct = useHeld(Direct, {}, []);
	async function start(peer: PersonId) {
		if (direct.kind !== "ready") return;
		const result = await action.run((ctx) => direct.held.plain.open({ scope, peer }, ctx));
		if (result.kind === "done") choose(result.value);
	}
	return (
		<>
			<Menu.Root popup={popup}>
				<Menu.Trigger
					render={
						<IconButton
							hierarchy="tertiary"
							density="compact"
							aria-label="New message"
							title="New message"
							disabled={action.pending}
						/>
					}
				>
					<EditSquareIcon />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="end" sideOffset={4}>
						<Menu.Popup>
							<Picker scope={scope} start={start} />
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			<ErrorLine text={action.error} />
		</>
	);
}
function Picker({ scope, start }: { scope: WorkspaceId; start: (peer: PersonId) => void }) {
	const people = usePeople(scope);
	const me = useMe();
	if (people.kind === "failed") return <ErrorLine text={people.error} />;
	if (people.kind === "unavailable") return <Menu.Item disabled>People unavailable</Menu.Item>;
	if (people.kind !== "ready" || me?.kind !== "person") return <Menu.Item disabled>Loading people…</Menu.Item>;
	const contacts = people.rows.flatMap(({ party, name }) =>
		party.kind === "person" && party.person !== me.person ? [{ person: party.person, name }] : [],
	);
	return (
		<Menu.Group>
			<Menu.GroupLabel>New direct message</Menu.GroupLabel>
			{!contacts.length && <Menu.Item disabled>No other people here</Menu.Item>}
			{contacts.map(({ person, name }) => (
				<Menu.Item key={person} icon={<PersonIcon />} title={person} onClick={() => start(person)} closeOnClick>
					{name}
				</Menu.Item>
			))}
		</Menu.Group>
	);
}
