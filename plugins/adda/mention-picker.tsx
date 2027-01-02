import { Composer, IconButton } from "@earendil-works/elanor-react";
import { type PersonId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { usePeople } from "@earendil-works/pi-roam/v1/web";
import { createContext, useMemo } from "react";

export const MentionScope = createContext<WorkspaceId | null>(null);
export type PersonChip = { person: PersonId; name: string; id: string; label: string };
const triggers = [{ character: "@", spaces: 1 }];
export function PersonPicker({ workspace }: { workspace: WorkspaceId }) {
	const people = usePeople(workspace);
	const contacts = useMemo(
		() =>
			people.kind === "ready"
				? people.rows.flatMap(({ party, name }) =>
						party.kind === "person" ? [{ person: party.person, name }] : [],
					)
				: [],
		[people],
	);
	const match = Composer.useSuggestionMatch(triggers);
	const actions = Composer.useActions<PersonChip>();
	const results = useMemo(
		() =>
			match && people.kind === "ready"
				? {
						match,
						items: contacts.filter((c) => c.name.toLocaleLowerCase().includes(match.query.toLocaleLowerCase())),
					}
				: undefined,
		[match, contacts, people.kind],
	);
	return (
		<Composer.Suggestions
			match={match}
			results={results}
			onItemPick={(person, match, { event }) => {
				actions.insert(
					{ ...person, id: uuidv7(), label: `@${person.name}` },
					{ at: match.range, space: true, reason: "item-press", event },
				);
			}}
		>
			<Composer.SuggestionStatus />
			<Composer.SuggestionPortal>
				<Composer.SuggestionPositioner>
					<Composer.SuggestionPopup>
						<Composer.SuggestionList aria-label="Channel members">
							{results?.items.map(({ person, name }, index) => (
								<Composer.SuggestionItem key={person} index={index} title={person}>
									{name}
								</Composer.SuggestionItem>
							))}
						</Composer.SuggestionList>
						<Composer.SuggestionEmpty>No matching channel members</Composer.SuggestionEmpty>
					</Composer.SuggestionPopup>
				</Composer.SuggestionPositioner>
			</Composer.SuggestionPortal>
		</Composer.Suggestions>
	);
}
export function MentionButton() {
	const actions = Composer.useActions<PersonChip>();
	return (
		<IconButton
			aria-label="Mention someone"
			hierarchy="tertiary"
			onClick={() => {
				actions.focus({ at: "caret" });
				actions.insert("@", { space: true });
			}}
		>
			@
		</IconButton>
	);
}
