import { IconButton } from "@earendil-works/elanor-react";
import type { RequestView } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./inbox.module.css";
import { messages } from "./messages.ts";
import { clarification, destination } from "./wait-what.ts";

export function Clarify({ row }: { row: RequestView }) {
	const { t } = useMessages(messages);
	const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
	// Don't wake every asking conversation when the Inbox opens.
	const feed = useHeld(AgentConversation, state === "sending" ? destination(row) : undefined, []);
	const held = feed.kind === "ready" ? feed.held : undefined;
	const { run } = useAction(held);
	const sending = useRef(false);
	useEffect(() => {
		if (state === "sent") {
			const timer = setTimeout(() => setState("idle"), 3000);
			return () => clearTimeout(timer);
		}
		if (state !== "sending" || sending.current) return;
		const sender = held?.can.send;
		if (sender) {
			sending.current = true;
			void run((ctx) => sender.submit(clarification(row.description), ctx)).then((result) => {
				sending.current = false;
				setState(result.kind === "done" ? "sent" : "failed");
			});
		} else if (held || feed.kind === "failed" || feed.kind === "unavailable") setState("failed");
	}, [state, held, feed.kind, run, row.description]);
	const label = state === "failed" ? t("failed") : state === "sent" ? t("askedAgain") : t("waitWhat");
	return (
		<IconButton
			className={styles.clarify}
			density="compact"
			hierarchy="tertiary"
			aria-label={label}
			title={label}
			data-wait-what={state}
			disabled={state === "sending" || state === "sent"}
			onClick={() => setState("sending")}
		>
			<span aria-hidden="true">{{ idle: "?", sending: "…", sent: "✓", failed: "!" }[state]}</span>
		</IconButton>
	);
}
