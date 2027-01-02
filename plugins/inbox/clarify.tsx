import { Button } from "@earendil-works/elanor-react";
import { type RequestView, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { messages } from "./messages.ts";
import { Explanation } from "./own.ts";
import { clarification, destination } from "./wait-what.ts";

export function Clarify({ row, detail }: { row: RequestView; detail: Element }) {
	const { t } = useMessages(messages);
	const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
	const response = useHeld(Explanation, { request: row.request }, ["revision"]);
	const desk = response.kind === "ready" ? response.held : undefined;
	const revision = desk?.data.revision;
	const { overlap } = useAction(desk);
	const [text, setText] = useState("");
	useEffect(() => {
		if (!desk || !revision) return;
		let active = true;
		void overlap((ctx) => desk.plain.access({}, ctx)).then((result) => {
			if (active && result.kind === "done") setText(result.value.text);
		});
		return () => {
			active = false;
		};
	}, [revision, desk, overlap]);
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
		if (sender && desk) {
			sending.current = true;
			void run(async (ctx) => {
				const token = uuidv7();
				await desk.plain.access({ token }, ctx);
				return sender.submit(clarification(row.description, token), ctx);
			}).then((result) => {
				sending.current = false;
				setState(result.kind === "done" ? "sent" : "failed");
			});
		} else if (held || feed.kind === "failed" || feed.kind === "unavailable") setState("failed");
	}, [state, desk, held, feed.kind, run, row.description]);
	return (
		<>
			{text &&
				createPortal(
					<p
						data-inbox-explanation=""
						aria-live="polite"
						style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
					>
						{text}
					</p>,
					detail.querySelector("header") ?? detail,
				)}
			<Button
				hierarchy="tertiary"
				title={state === "failed" ? t("failed") : t("waitWhatHint")}
				data-wait-what={state}
				disabled={!desk || state === "sending" || state === "sent"}
				onClick={() => setState("sending")}
			>
				{state === "sent" ? t("askedAgain") : state === "failed" ? t("retryWaitWhat") : t("waitWhat")}
			</Button>
		</>
	);
}
