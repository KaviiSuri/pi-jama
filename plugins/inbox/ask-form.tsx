// A question's buttons: the recommended one first in weight, anything else a press away, the background folded.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, TextArea } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ArtifactDetails } from "./artifact.tsx";
import type { AskAnswer, AskInput } from "./contract.ts";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";

type Props = RequestFormProps<AskInput, Static<typeof AskAnswer>>;

export function AskForm({ input, status, mine, canAnswer, pending, failed, answer }: Props) {
	const { t } = useMessages(messages);
	const { options = [], recommended, because = "", more = "" } = input;
	const [text, setText] = useState<string | undefined>(options.length === 0 ? "" : undefined);
	const best = recommended === undefined ? undefined : options[recommended];
	const off = !canAnswer || pending;
	const details = input.artifact ? <ArtifactDetails artifact={input.artifact} /> : null;
	if (status !== "open" || mine) return details;
	const send = () => {
		if (text !== undefined && text.trim() !== "") void answer({ text: text.trim() });
	};
	return (
		<div className={styles.form} data-kavii-ask="">
			{details}
			{best === undefined ? null : (
				<p className={styles.quiet}>{t("recommended", best, because.replaceAll("`", ""))}</p>
			)}
			{text === undefined ? (
				<div className={styles.buttons} data-inbox-actions="">
					{options.map((option) => (
						<Button
							data-option={option}
							disabled={off}
							hierarchy={option === best ? "primary" : "secondary"}
							key={option}
							onClick={() => void answer({ text: option })}
						>
							{option}
						</Button>
					))}
					<Button disabled={off} hierarchy="tertiary" onClick={() => setText("")}>
						{t(input.artifact?.test ? "observation" : "other")}
					</Button>
				</div>
			) : (
				<>
					<TextArea
						aria-label={t(input.artifact?.test ? "observation" : "answer")}
						disabled={off}
						onValueChange={setText}
						placeholder={t(input.artifact?.test ? "observation" : "answer")}
						rows={2}
						value={text}
					/>
					<div className={styles.buttons} data-inbox-actions="">
						<Button disabled={off || text.trim() === ""} hierarchy="primary" onClick={send}>
							{t("send")}
						</Button>
					</div>
				</>
			)}
			{more.trim() === "" ? null : (
				<details className={styles.more}>
					<summary>{t("more")}</summary>
					<Markdown text={more} />
				</details>
			)}
			{failed ? <ErrorLine text={t("failed")} /> : null}
		</div>
	);
}
