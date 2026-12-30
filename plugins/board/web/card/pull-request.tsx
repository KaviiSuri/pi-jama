// A card's pull request in a word or two: its number, its checks and what reviewers said, as the board last read them.

import type { Desk } from "../../contract.ts";
import styles from "../board.module.css";
import { useT } from "../card-state.ts";

const TONES = { failing: "negative", changes: "warning", passing: "positive", approved: "positive" } as const;

export function PullRequestState({ url, desk }: { url: string; desk: Desk }) {
	const t = useT();
	// Only what `gh` answers for a web address becomes a link.
	if (!url.startsWith("https://")) return null;
	const { checks, verdict } = desk;
	return (
		<span className={styles.pull}>
			<a className={styles.link} href={url} rel="noreferrer" target="_blank">
				{t("pullRequest")} #{url.split("/").at(-1)}
			</a>
			{checks === "none" ? null : (
				<span className={styles.pullWord} data-tone={TONES[checks as "failing"] ?? "quiet"}>
					{t(`checks_${checks}`)}
				</span>
			)}
			{verdict === "none" ? null : (
				<span className={styles.pullWord} data-tone={TONES[verdict as "approved"] ?? "quiet"}>
					{t(`verdict_${verdict}`)}
				</span>
			)}
		</span>
	);
}
