import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Artifact } from "./contract.ts";

export async function checkArtifact(artifact: Artifact | undefined, ctx: Ctx<PiRoamPrincipal>) {
	if (artifact) await getThingWith(DocumentKind, artifact.document, "read", ctx);
}
