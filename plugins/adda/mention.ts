import { arr, int, obj, PersonId, type Static, str } from "@earendil-works/pi-roam/v1";
// Offsets use JS string indices, including for astral characters before a chip.
export const Mention = obj({ person: PersonId, name: str({ min: 1, max: 4000 }), start: int({ min: 0, max: 3999 }) });
export type Mention = Static<typeof Mention>;
export const limit = 20;
export const Mentions = arr(Mention, { max: limit });
export type Draft = { request: string; text: string; mentions?: Mention[] };
export function sameMentions(a: readonly Mention[] = [], b: readonly Mention[] = []) {
	return (
		a.length === b.length &&
		a.every(({ person, name, start }, i) => person === b[i]?.person && name === b[i]?.name && start === b[i]?.start)
	);
}
