import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld, useMe, usePeople } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { Direct } from "./dm.ts";

export function StartDM({ scope, choose }: { scope: WorkspaceId; choose: (id: WorkspaceId) => void }) {
	const [show, toggle] = useState(false);
	return (
		<>
			<button type="button" aria-expanded={show} onClick={() => toggle(!show)}>
				+ New message
			</button>
			{show && (
				<Picker
					scope={scope}
					choose={(id) => {
						toggle(false);
						choose(id);
					}}
				/>
			)}
		</>
	);
}
function Picker({ scope, choose }: { scope: WorkspaceId; choose: (id: WorkspaceId) => void }) {
	const people = usePeople(scope);
	const me = useMe();
	const direct = useHeld(Direct, {}, []);
	const action = useAction();
	if (people.kind === "failed") return <ErrorLine text={people.error} />;
	if (people.kind !== "ready" || direct.kind !== "ready" || me?.kind !== "person") return null;
	const contacts = people.rows.flatMap(({ party, name }) =>
		party.kind === "person" && party.person !== me.person ? [{ person: party.person, name }] : [],
	);
	const start = async (peer: PersonId) => {
		const result = await action.run((ctx) => direct.held.plain.open({ scope, peer }, ctx));
		if (result.kind === "done") choose(result.value);
	};
	return (
		<>
			{contacts.length === 0 && <p>No other people here.</p>}
			{contacts.map(({ person, name }) => (
				<button type="button" key={person} title={person} disabled={action.pending} onClick={() => start(person)}>
					{name}
				</button>
			))}
			<ErrorLine text={action.error} />
		</>
	);
}
