// What the board asks people, as the Inbox and the session show it: the line is the request's heading, then what it
// takes to decide, the buttons, and the rest folded.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button } from "@earendil-works/elanor-react";
import type { Static, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { useComponent, useLinks } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ArtifactDetails } from "../../inbox/artifact.tsx";
import type { Review, Trouble } from "../contract.ts";
import { PullChanges } from "../contract.web.ts";
import styles from "./board.module.css";
import { useT } from "./card-state.ts";

type ReviewProps = RequestFormProps<Static<typeof Review.input>, Static<typeof Review.answer>>;
type TroubleProps = RequestFormProps<Static<typeof Trouble.input>, Static<typeof Trouble.answer>>;

export function ReviewForm({ input, status, canAnswer, pending, answer }: ReviewProps) {
	const t = useT();
	const Changes = useComponent(PullChanges);
	const [stale, setStale] = useState(false);
	const [text, setText] = useState<string>();
	const off = !canAnswer || pending;
	return (
		<div className={styles.asks} data-review={input.card}>
			{input.tests === "" ? null : <p>{t("testsSaid", input.tests.replaceAll("`", ""))}</p>}
			{input.pr.startsWith("https://") ? (
				<p>
					<a className={styles.link} href={input.pr} rel="noreferrer" target="_blank">
						Open on GitHub #{input.pr.split("/").at(-1)}
					</a>
					{input.checks === "none" ? null : `, ${t(`checks_${input.checks}`)}`}
				</p>
			) : null}
			{input.pr.startsWith("https://") &&
				(Changes ? (
					<Changes url={input.pr} expected={input.revision} onStale={setStale} />
				) : (
					<p>Inline diff unavailable. Enable Pull requests or open GitHub.</p>
				))}
			{input.lead === "" ? null : <p>{t("leadSaid", input.lead.replaceAll("`", ""))}</p>}
			{status !== "open" ? null : text === undefined ? (
				<div className={styles.buttons} data-inbox-actions="">
					<Button
						data-approve=""
						disabled={off || stale}
						hierarchy="primary"
						onClick={() => void answer({ land: true })}
					>
						{t("landIt")}
					</Button>
					<Button data-send-back="" disabled={off} hierarchy="secondary" onClick={() => setText("")}>
						{t("requestChanges")}
					</Button>
					<At card={input.card} label={t("seeChanges")} piece="~changes" place={input.place} />
				</div>
			) : (
				<Words
					label={t("whatChanges")}
					off={off}
					onCancel={() => setText(undefined)}
					onSend={(words) => void answer({ land: false, text: words })}
					send={t("sendChanges")}
					setText={setText}
					text={text}
				/>
			)}
			<More text={input.more} />
		</div>
	);
}

export function TroubleForm({ input, status, canAnswer, pending, answer }: TroubleProps) {
	const t = useT();
	const { options, recommended, again, words } = input;
	const [text, setText] = useState<string | undefined>(words && !again && options.length === 0 ? "" : undefined);
	const best = recommended === null ? undefined : options[recommended];
	const off = !canAnswer || pending;
	return (
		<div className={styles.asks} data-trouble={input.card}>
			{input.artifact && <ArtifactDetails artifact={input.artifact} />}
			{best === undefined ? null : <p>{t("recommended", best, input.because.replaceAll("`", ""))}</p>}
			{status !== "open" ? null : text === undefined ? (
				<div className={styles.buttons} data-inbox-actions="">
					{again ? (
						<Button data-again="" disabled={off} hierarchy="primary" onClick={() => void answer({ again: true })}>
							{t("tryAgain")}
						</Button>
					) : null}
					{options.map((option) => (
						<Button
							data-option={option}
							disabled={off}
							hierarchy={option === best ? "primary" : "secondary"}
							key={option}
							onClick={() => void answer({ again: false, text: option })}
						>
							{option}
						</Button>
					))}
					{words ? (
						<Button disabled={off} hierarchy="tertiary" onClick={() => setText("")}>
							{t("reply")}
						</Button>
					) : null}
					{input.card === "" ? null : (
						<At card={input.card} label={t("seeSubtask")} piece="~card" place={input.place} />
					)}
				</div>
			) : (
				<Words
					label={t("replyHere")}
					off={off}
					onCancel={again || options.length > 0 ? () => setText(undefined) : undefined}
					onSend={(said) => void answer({ again: false, text: said })}
					send={t("send")}
					setText={setText}
					text={text}
				/>
			)}
			<More text={input.more} />
		</div>
	);
}

function Words({
	text,
	setText,
	label,
	send,
	off,
	onSend,
	onCancel,
}: {
	text: string;
	setText: (text: string) => void;
	label: string;
	send: string;
	off: boolean;
	onSend: (text: string) => void;
	onCancel: (() => void) | undefined;
}) {
	const t = useT();
	return (
		<>
			<textarea
				aria-label={label}
				className={styles.field}
				onChange={(event) => setText(event.target.value)}
				placeholder={label}
				rows={3}
				value={text}
			/>
			<div className={styles.buttons} data-inbox-actions="">
				<Button disabled={off || text.trim() === ""} hierarchy="primary" onClick={() => onSend(text.trim())}>
					{send}
				</Button>
				{onCancel === undefined ? null : (
					<Button hierarchy="tertiary" onClick={onCancel}>
						{t("cancel")}
					</Button>
				)}
			</div>
		</>
	);
}

/** A way to the card, on its task's page. */
function At({ place, card, piece, label }: { place: WorkspaceId; card: string; piece: string; label: string }) {
	const links = useLinks();
	const to = { kind: "app", app: CodingApp, piece: [piece, card] } as const;
	return (
		<a className={styles.link} href={links.href({ kind: "workspace", workspace: place }, to)}>
			{label}
		</a>
	);
}

function More({ text }: { text: string }) {
	const t = useT();
	if (text.trim() === "") return null;
	return (
		<details className={styles.asksMore}>
			<summary>{t("more")}</summary>
			<div className={styles.words}>
				<Markdown text={text} />
			</div>
		</details>
	);
}
