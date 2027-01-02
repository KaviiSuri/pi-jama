import { Composer, type ComposerValue, IconButton } from "@earendil-works/elanor-react";
import { type PersonId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { usePeople } from "@earendil-works/pi-roam/v1/web";
import { createContext, type RefObject, useMemo } from "react";

import type { AskProps } from "./ask.ts";
export const MentionScope = createContext<Pick<AskProps, "channel" | "thing" | "name" | "peer"> | null>(null);
export type PersonChip = { person: PersonId; name: string; id: string; label: string };
const triggers = [{ character: "@", spaces: 1 }];
type Trigger = { prefix: RefObject<ComposerValue<PersonChip> | undefined> };
export function PersonPicker({
	workspace,
	ask,
	prefix,
}: Trigger & { workspace: WorkspaceId; ask: (() => void) | undefined }) {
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
						items: [
							...contacts.filter((c) => c.name.toLocaleLowerCase().includes(match.query.toLocaleLowerCase())),
							...(ask ? [{ ask }] : []),
						],
					}
				: undefined,
		[match, contacts, people.kind, ask],
	);
	return (
		<Composer.Suggestions
			match={match}
			results={results}
			onItemPick={(person, match, { event }) => {
				if ("ask" in person) {
					// Only consume the empty picker trigger; preserve typed text and chips.
					if (!match.query) {
						const { start, end } = match.range;
						const addedSpace = prefix.current === actions.getValue();
						actions.insert("", {
							at: { start: addedSpace ? start - 1 : start, end },
							reason: "item-press",
							event,
						});
					}
					person.ask();
					return;
				}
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
							{results?.items.map((item, index) =>
								"ask" in item ? (
									<Composer.SuggestionItem key="ask" index={index}>
										Ask a bot…
									</Composer.SuggestionItem>
								) : (
									<Composer.SuggestionItem key={item.person} index={index} title={`${item.name} · Person`}>
										{item.name} {ask && <small>Person</small>}
									</Composer.SuggestionItem>
								),
							)}
						</Composer.SuggestionList>
						<Composer.SuggestionEmpty>No matching channel members</Composer.SuggestionEmpty>
					</Composer.SuggestionPopup>
				</Composer.SuggestionPositioner>
			</Composer.SuggestionPortal>
		</Composer.Suggestions>
	);
}
export function MentionButton({ prefix }: Trigger) {
	const actions = Composer.useActions<PersonChip>();
	return (
		<IconButton
			aria-label="Mention someone"
			hierarchy="tertiary"
			onClick={() => {
				// Append at a word boundary without overwriting a selected draft.
				actions.focus({ at: "end" });
				const last = actions.getValue().at(-1);
				const space = typeof last === "string" && /\S$/u.test(last);
				prefix.current = actions.insert(space ? " @" : "@") && space ? actions.getValue() : undefined;
			}}
		>
			@
		</IconButton>
	);
}
