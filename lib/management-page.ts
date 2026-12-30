import { type AnyKind, type FacetSelf, obj, str, type ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	MAKER_NOTE,
	makeAsAgents,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";

/** An owner can put these empty management views where they work, rather than pinning them in Global. */
export function managementPage(self: FacetSelf, kind: AnyKind, name: string) {
	thingTools(self, kind, {
		description: `${name}: place the management page in a workspace.`,
		tools: ({ here }) => [
			defineTool({
				name: "make",
				description: `Create the ${name} page (${WORKSPACE_FROM}). Needs Admin. ${MAKER_NOTE}`,
				parameters: obj({ workspace: WorkspaceId }),
				structuredOutputSchema: obj({ thing: str<ThingId>() }),
				execute: async ({ workspace }, _api, context) => {
					const thing = await chord(
						(ctx) => makeAsAgents(here, workspace, kind, { name, input: {} }, ctx),
						context,
					);
					return answered({ thing });
				},
			}),
		],
	});
}
