import type { FacetHost, PersonId, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { channelAccess } from "./presence-server.ts";
import { Typing, Typists } from "./typing.ts";

export function serveTyping(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Typing, () => ({}), { admit: channelAccess("write") });
	host.serve(
		Typists,
		({ workspace, root }, reader, _admission, self) => ({
			people: self.derive([host.references(Typing)], ([refs]) => {
				const people = new Map<PersonId, string>();
				for (const { params, principal } of refs) {
					if (params.workspace !== workspace || params.root !== root || principal?.kind !== "person") continue;
					if (reader.kind === "person" && principal.person !== reader.person)
						people.set(principal.person, principal.name);
				}
				return Array.from(people, ([person, name]) => ({ person, name }));
			}),
		}),
		{ admit: channelAccess("read") },
	);
}
