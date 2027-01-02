import {
	type AdmitSelf,
	allow,
	constant,
	deny,
	type FacetHost,
	type PersonId,
	type PiRoamPrincipal,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { givesTo, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { adda, Channel, Log } from "./contract.ts";
import { ChannelPresence, OnlinePeople } from "./presence.ts";

// One projection per open channel, shared across all its readers. Chord removes
// a reference on disconnect, release or loss of admission; no leases or writes.
const Here = adda.local("here", { version: 1, params: { workspace: WorkspaceId }, members: { people: OnlinePeople } });
const admitted = allow({});
const unavailable = deny("Channel unavailable");
export function servePresence(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Here, ({ workspace }, self) => ({
		people: self.derive([host.references(ChannelPresence)], ([refs]) => {
			const people = new Map<PersonId, string>();
			for (const { principal, params } of refs) {
				if (params.workspace === workspace && principal?.kind === "person")
					people.set(principal.person, principal.name);
			}
			return Array.from(people, ([person, name]) => ({ person, name })).sort(
				(a, b) => a.name.localeCompare(b.name) || a.person.localeCompare(b.person),
			);
		}),
	}));
	host.serve(ChannelPresence, (params, _principal, _admission, self) => ({ people: self.get(Here, params).people }), {
		admit: channelAccess("read"),
	});
}

// The same live channel boundary for online readers and transient writers.
export function channelAccess(tick: "read" | "write") {
	return ({ workspace }: { workspace: WorkspaceId }, principal: PiRoamPrincipal, self: AdmitSelf) => {
		if (principal.kind !== "person") return constant(unavailable);
		const kind = self.get(WorkspaceKindOf, { workspace }).kind;
		return self.derive([kind, givesTo(self, workspace, principal)], ([type, answers]) =>
			type === Channel.name &&
			Object.values(answers).some((row) => row.depth === 0 && row.kind === Log.name && row.ticks.includes(tick))
				? admitted
				: unavailable,
		);
	};
}
