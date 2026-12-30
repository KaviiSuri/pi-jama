import { ThingPlace } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { Artifact } from "./contract.ts";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";

// Resolve again as the reader. Never copy document contents or trust an agent-supplied URL.
export function ArtifactDetails({ artifact: { document: thing, evidence, test } }: { artifact: Artifact }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const place = useHeld(ThingPlace, { thing }, ["workspace"]);
	const at = place.kind === "ready" ? { workspace: place.held.data.workspace, thing } : undefined;
	const doc = useHeld(DocumentKind.contract, at, []);
	return (
		<section className={styles.artifact} data-ask-artifact="">
			{at && doc.kind === "ready" && doc.held.can.read ? (
				<a href={links.href({ kind: "thing", ...at })} target="_blank" rel="noreferrer">
					{t("openArtifact")} ↗
				</a>
			) : (
				<span className={styles.quiet}>{t("unavailable")}</span>
			)}
			<div>
				<strong>{t("evidence")}: </strong>
				{evidence}
			</div>
			{test && (
				<>
					<strong>{t("steps")}</strong>
					<ol>
						{test.steps.map((step, i) => (
							<li key={`${i}:${step}`}>{step}</li>
						))}
					</ol>
					<div>
						<strong>{t("expected")}: </strong>
						{test.expected}
					</div>
				</>
			)}
		</section>
	);
}
