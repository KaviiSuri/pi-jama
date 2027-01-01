import { allow, constant, deny, type FacetHost, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Voice } from "./own.ts";

export function serveVoice(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Voice,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			return {
				say: async ({ conversation, author, text, id }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					await open.ready(ctx);
					await open.submit(conversation, { text, author, requestId: id, whenBusy: "steer" }, ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("inbox: the server only")),
		},
	);
}
