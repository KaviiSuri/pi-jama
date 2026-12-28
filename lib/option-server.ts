import {
	type AdmitSelf,
	allow,
	type Context,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type Self,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { StartOption, StartWith } from "./option.ts";

export type Root = Ctx<PiRoamPrincipal>;
export type Begun =
	| { readonly kind: "go" }
	| { readonly kind: "note"; readonly note: string }
	| { readonly kind: "end" };

const NOT_HERE = deny("not present there");
const PRESENT = allow({});

/** People and agents present in a place; who isn't has nothing to do with it. */
export function admitPresent(place: SessionId | WorkspaceId, principal: PiRoamPrincipal, self: AdmitSelf) {
	const answers = givesTo(self, place as SessionId, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, place) ? PRESENT : NOT_HERE));
}

/** A choice nobody took back, as its page was closed, is not for whatever starts there much later. */
const STALE_MS = 60 * 60_000;

/**
 * Serves an option. What `apply` answers runs once for a session made while it was on, `place` being where it was made; its agent's
 * first request waits for that.
 */
export function serveStartOption(
	host: FacetHost<PiRoamPrincipal>,
	option: StartOption,
	begin: StartWith,
	apply: (
		self: Self<PiRoamPrincipal>,
	) => (
		at: { readonly session: SessionId; readonly place: WorkspaceId; readonly text: string },
		root: Root,
	) => Promise<Begun>,
): void {
	/** Per place, newest first; in memory, as each is used seconds after it was made. */
	const chosen = new Map<WorkspaceId, readonly { readonly on: boolean; readonly from: number }[]>();
	const asked = new Set<SessionId>();
	/** Whether it was on when `session` was made: its id (a UUIDv7) begins with that moment. */
	const wasOn = (session: SessionId, place: WorkspaceId): boolean => {
		const made = Number.parseInt(session.replaceAll("-", "").slice(0, 12), 16);
		const choice = chosen.get(place)?.find((each) => each.from <= made);
		return choice?.on === true && made - choice.from < STALE_MS;
	};
	host.serve(
		option,
		({ place }) => ({
			choose: async ({ on }) => {
				chosen.set(place, [{ on, from: Date.now() }, ...(chosen.get(place) ?? [])].slice(0, 20));
				return null;
			},
		}),
		{ admit: ({ place }, principal, self) => admitPresent(place, principal, self) },
	);
	host.serve(
		begin,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const applied = apply(self);
			return {
				begin: ({ text }, ctx: Context) =>
					runtime.value.host.root(async (root) => {
						if (asked.has(session)) return { kind: "go" as const };
						asked.add(session);
						const own = await root.get(Workspace, { workspace: session });
						const { parent } = await until(own.info, () => true, root);
						if (parent === null || !wasOn(session, parent)) return { kind: "go" as const };
						return applied({ session, place: parent, text }, root);
					}, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "server" || (principal.kind === "worker" && principal.session === session)
						? allow({})
						: deny("its own worker only"),
				),
		},
	);
}
