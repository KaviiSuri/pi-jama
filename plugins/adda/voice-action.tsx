import { Button, IconButton } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	PageConnection,
	plugin,
	SheetFrame,
	useAction,
	useComponent,
	useHeld,
	useRegistry,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useContext, useState } from "react";
import { Log } from "./contract.ts";
import s from "./document.module.css";
import { MentionScope } from "./mention-picker.tsx";
import { ConversationShown } from "./typing-view.tsx";
import { currentSelection, type Selection } from "./voice-check.ts";

// Optional page component, not a Voice service hold or a microphone session.
const ReadAnswer = plugin("badlogic.voice").component<{ markdown: string }>("read-answer");
type Props = {
	workspace: WorkspaceId;
	thing: ThingId;
	message: Selection;
	Reader: ComponentType<{ markdown: string }>;
};
export function VoiceAction({ message }: { message: Selection }) {
	const Reader = useComponent(ReadAnswer);
	const room = useContext(MentionScope);
	const shown = useContext(ConversationShown);
	const online = useRegistry(PageConnection) === "connected";
	if (!Reader || !shown || !room || !online || message.deleted || !message.text.trim()) return null;
	const { channel, thing } = room;
	const key = [
		channel,
		thing,
		"root" in message ? message.root : 0,
		message.id,
		message.revision ?? 0,
		message.text,
	].join(":");
	return <Launch key={key} workspace={channel} thing={thing} message={message} Reader={Reader} />;
}
function Launch(props: Props) {
	const sheet = useSheet();
	return (
		<>
			<IconButton
				density="compact"
				hierarchy="tertiary"
				title="Read message aloud"
				aria-label="Read message aloud"
				onClick={() => sheet.open("voice")}
			>
				<svg
					aria-hidden="true"
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinecap="round"
					strokeLinejoin="round"
				>
					<path d="M3 9h4l5-4v14l-5-4H3zM16 9a5 5 0 0 1 0 6M19 6a9 9 0 0 1 0 12" />
				</svg>
			</IconButton>
			{sheet.isOpen("voice") && (
				<SheetFrame title="Read message aloud" onClose={sheet.close}>
					<Review {...props} close={sheet.close} />
				</SheetFrame>
			)}
		</>
	);
}
function Review({ workspace, thing, message, Reader, close }: Props & { close: () => void }) {
	const log = useHeld(Log.contract, { workspace, thing }, []);
	const check = useAction();
	const [approved, set] = useState<boolean>();
	const reader = log.kind === "ready" ? log.held.can.read : undefined;
	async function confirm() {
		if (!reader || check.pending) return;
		const result = await check.run((c) => currentSelection(reader, message, c));
		set(result.kind === "done" && result.value);
	}
	return (
		<div className={s.review}>
			<p>
				Voice uses this Pi’s configured speech service, which may be external. Allow Voice to read only this
				message?
			</p>
			<blockquote className={s.selection} dir="auto">
				{message.text}
			</blockquote>
			{approved === false && <output>Message changed or unavailable. Close and try again.</output>}
			<div className={s.actions}>
				<Button hierarchy="secondary" onClick={close}>
					{approved ? "Close" : "Cancel"}
				</Button>
				{approved && reader ? (
					<Reader markdown={message.text} />
				) : (
					<Button
						disabled={!reader || check.pending || approved === false}
						onClick={(e) => {
							if (e.isTrusted) void confirm();
						}}
					>
						Allow once
					</Button>
				)}
			</div>
		</div>
	);
}
