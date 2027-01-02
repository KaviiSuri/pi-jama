import {
	type Context,
	callerKeyOf,
	invalid,
	type PiRoamPrincipal,
	type Self,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { People, Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { Channel } from "./contract.ts";
import type { Draft } from "./mention.ts";

// The picker is a convenience, never proof of membership. A mention names
// someone who already reads this Log. It does not invite them or alter roles.
export function mentionCheck(self: Self<PiRoamPrincipal>, workspace: WorkspaceId, thing: ThingId) {
	const people = self.get(People, {});
	const things = self.get(Things, {});
	const kind = self.get(WorkspaceKindOf, { workspace }).kind;
	return async ({ text, mentions }: Draft, ctx: Context) => {
		if (!mentions?.length) return;
		const unavailable = () => invalid("args", "Mention unavailable. Pick a current channel member.");
		if (kind.value !== Channel.name) throw unavailable();
		let end = 0;
		for (const { person, start, name } of mentions) {
			const label = `@${name}`;
			if (start < end || !text.startsWith(label, start)) throw unavailable();
			end = start + label.length;
			const access = await things.answerOf(
				{ workspace, thing, callerKey: callerKeyOf({ kind: "person", person }) },
				ctx,
			);
			if (!access?.ticks.includes("read") || (await people.named({ person }, ctx))?.name !== name)
				throw unavailable();
		}
	};
}
