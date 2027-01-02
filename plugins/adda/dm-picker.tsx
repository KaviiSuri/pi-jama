import { Button, Checkbox, IconButton } from "@earendil-works/elanor-react";
import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	EditSquareIcon,
	ErrorLine,
	GroupIcon,
	Menu,
	PersonIcon,
	SheetFrame,
	useAction,
	useHeld,
	useMe,
	usePeople,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";

import { useState } from "react";
import { Direct } from "./dm.ts";
import s from "./group.module.css";
import { Groups, groupLimit } from "./group.ts";
export function StartDM({ scope, choose }: { scope: WorkspaceId; choose: (id: WorkspaceId) => void }) {
	const action = useAction();
	const popup = usePopup();
	const [group, show] = useState(false);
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
							<Menu.Item icon={<GroupIcon />} closeOnClick onClick={() => show(true)}>
								New group message
							</Menu.Item>
							<Picker scope={scope} start={start} />
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{group && <GroupPicker scope={scope} choose={choose} close={() => show(false)} />}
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
function GroupPicker({
	scope,
	choose,
	close,
}: {
	scope: WorkspaceId;
	choose: (id: WorkspaceId) => void;
	close: () => void;
}) {
	const groups = useHeld(Groups, {}, []);
	const people = usePeople(scope);
	const me = useMe();
	const action = useAction();
	const [selected, set] = useState<PersonId[]>([]);
	const contacts =
		people.kind === "ready" && me?.kind === "person"
			? people.rows.flatMap(({ party, name }) =>
					party.kind === "person" && party.person !== me.person ? [{ person: party.person, name }] : [],
				)
			: [];
	const missing = selected.some((id) => !contacts.some((p) => p.person === id));
	async function open() {
		if (groups.kind !== "ready" || missing) return;
		const result = await action.run((c) => groups.held.plain.open({ scope, peers: selected }, c));
		if (result.kind === "done") {
			close();
			choose(result.value);
		}
	}
	return (
		<SheetFrame title="New group message" onClose={close}>
			<div className={s.body}>
				<p>
					Choose 2–{groupLimit - 1} people. The same group reopens its history. A different group starts
					separately.
				</p>
				{people.kind === "ready" && contacts.length < 2 && <p>Not enough other people here.</p>}
				{people.kind === "failed" && <ErrorLine text={people.error} />}
				<div className={s.list}>
					{contacts.map(({ person, name }) => {
						const checked = selected.includes(person);
						return (
							// biome-ignore lint/a11y/noLabelWithoutControl: Elanor checkbox is inside its label.
							<label key={person} title={person}>
								<Checkbox.Root
									aria-label={name}
									checked={checked}
									disabled={action.pending || (!checked && selected.length >= groupLimit - 1)}
									onCheckedChange={(on) =>
										set((current) => (on ? [...current, person] : current.filter((id) => id !== person)))
									}
								>
									<Checkbox.Indicator />
								</Checkbox.Root>
								{name}
							</label>
						);
					})}
				</div>
				{missing && <p>Someone is no longer available. Reopen the picker to start over.</p>}
				<ErrorLine text={action.error} />
				<footer>
					<Button hierarchy="secondary" onClick={close}>
						Cancel
					</Button>
					<Button
						hierarchy="primary"
						disabled={groups.kind !== "ready" || missing || selected.length < 2 || action.pending}
						onClick={() => void open()}
					>
						Open group
					</Button>
				</footer>
			</div>
		</SheetFrame>
	);
}
