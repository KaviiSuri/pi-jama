// Talking to a board's orchestrator: its one long session beside the board, and before that the field whose first
// message makes it. Also the strip of its runs above the columns.

import { uuidv7 } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useRef } from "react";
import { isAbandoned, isDone, markOf } from "../../shared/cards.ts";
import styles from "../board.module.css";
import type { BoardHeld } from "../board-hold.ts";
import { byIdOf } from "../card/actions.tsx";
import { useT } from "../card-state.ts";
import type { DraftNow } from "../parts/composer.tsx";

/** Sends a draft to the orchestrator; a retry of the same words says them once. */
export function useTell(held: BoardHeld, draft: DraftNow, told: () => void) {
	const action = useAction(held);
	const id = useRef(uuidv7());
	const tell = held.can.write?.tell;
	const send = () => {
		if (draft.empty || draft.uploading || tell === undefined) return;
		void action
			.run((ctx) =>
				tell({ id: id.current, text: draft.text.trim(), files: draft.files.map((file) => file.id) }, ctx),
			)
			.then((result) => {
				if (result.kind !== "done") return;
				id.current = uuidv7();
				draft.clear();
				told();
			});
	};
	return { send, pending: action.pending, error: action.error };
}

/** The active runs: how far each is, and what holds it up. */
export function Runs({ held }: { held: BoardHeld }) {
	const t = useT();
	const action = useAction(held);
	const byId = byIdOf(held);
	const active = held.data.runs.filter((run) => run.state === "active");
	if (active.length === 0) return null;
	return (
		<div className={styles.runs}>
			{active.map((run) => {
				const cards = run.cards.flatMap((id) => byId.get(id) ?? []);
				const marks = cards.map((card) => markOf(card, byId));
				const count = (...which: string[]) => marks.filter((mark) => which.includes(mark)).length;
				const done = cards.filter(isDone).length;
				const given = cards.filter(isAbandoned).length;
				const parts = [
					t("runDone", done, run.cards.length),
					...(given > 0 ? [t("runAbandoned", given)] : []),
					...(count("running", "working") > 0 ? [t("runRunning", count("running", "working"))] : []),
					...(count("queued", "blocked") > 0 ? [t("queuedCount", count("queued", "blocked"))] : []),
				];
				const needs = count("asking", "review", "failed", "stalled", "stopped");
				const write = held.can.write;
				return (
					<section aria-label={run.title} className={styles.run} data-run={run.id} key={run.id} title={run.goal}>
						<b className={styles.runTitle}>{run.title}</b>
						<progress aria-label={t("runDone", done, run.cards.length)} max={run.cards.length} value={done} />
						<span className={styles.quiet}>{parts.join(" · ")}</span>
						{needs === 0 ? null : (
							<span className={styles.mark} data-tone="warning">
								{t("runNeeds", needs)}
							</span>
						)}
						{write === undefined ? null : (
							<button
								className={styles.textButton}
								onClick={() => void action.run((ctx) => write.stopRun({ run: run.id }, ctx))}
								title={t("stopRunHelp")}
								type="button"
							>
								{t("stopRun")}
							</button>
						)}
					</section>
				);
			})}
			<ErrorLine text={action.error} />
		</div>
	);
}
