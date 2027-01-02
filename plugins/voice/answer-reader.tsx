import { IconButton } from "@earendil-works/elanor-react";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import type { AnswerFootProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type ResolvedVoice, resolved } from "./choice.ts";
import { VoiceService } from "./contract.ts";
import { PlayIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import { stopSample } from "./page-fetch.ts";
import { useSpeaking } from "./speaking.ts";
import { AnswerReader, sentences } from "./voice/reader.ts";
import { callValue } from "./voice-button.tsx";

const READ = ["voices", "speaker", "setup"] as const;
const params = {};
let current: AnswerReader | undefined;
let service: { address: () => Promise<string>; voice: ResolvedVoice } | undefined;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
	listeners.add(fn);
	return () => {
		listeners.delete(fn);
	};
}
const ready = () => !!service;

// One service hold per page, not per historical message. AnswerFoot has no session or workspace.
export function ReaderLifetime() {
	const hold = useHeld(VoiceService, params, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);

	const { speaking } = useSpeaking();
	useLayoutEffect(() => {
		service =
			held?.data.setup.state === "ready" && held.data.voices
				? {
						address: async () => (await callValue(overlap, (ctx) => held.plain.startUrl({}, ctx))).url,
						voice: resolved(held.data.voices, held.data.speaker, speaking),
					}
				: undefined;
		if (!service) current?.stop();
		for (const fn of listeners) fn();
	});
	useLayoutEffect(
		() => () => {
			service = undefined;
			current?.stop();
		},
		[],
	);
	return null;
}

export function ReadableFoot(props: AnswerFootProps) {
	return (
		<props.BuiltIn
			{...props}
			quoteButton={
				<>
					{props.quoteButton}
					<ReadAction key={props.answer.key} markdown={props.answer.markdown} />
				</>
			}
		/>
	);
}

function ReadAction({ markdown }: { markdown: string }) {
	const { t } = useMessages(messages);
	const available = useSyncExternalStore(subscribe, ready);
	const shown = usePaneShown();
	const lines = useMemo(() => (available && shown ? sentences(markdown) : []), [available, shown, markdown]);
	const [player, setPlayer] = useState<AnswerReader>();
	const [paused, setPaused] = useState(false);
	const [failed, setFailed] = useState(false);
	useLayoutEffect(() => {
		if (!lines.length) player?.stop();
		return () => player?.stop();
	}, [player, lines]);
	if (!lines.length) return null;
	const label = player ? t(paused ? "resumeAnswer" : "pauseAnswer") : t("readAnswer");
	function press() {
		if (player) {
			player.pause(!paused);
			setPaused(!paused);
			return;
		}
		if (!service) return;
		current?.stop();
		stopSample();
		setFailed(false);
		setPaused(false);
		try {
			const next = new AnswerReader(lines, service.address, service.voice, (failed) => {
				if (current === next) current = undefined;
				setPlayer(undefined);
				setFailed(failed);
			});
			current = next;
			setPlayer(next);
		} catch {
			setFailed(true);
		}
	}
	return (
		<>
			<IconButton
				title={label}
				aria-label={label}
				data-voice-read=""
				onClick={(event) => {
					if (event.isTrusted) press();
				}}
			>
				{!player ? (
					<svg
						aria-hidden="true"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinecap="round"
						strokeLinejoin="round"
					>
						<path d="M3 9h4l5-4v14l-5-4H3zM16 9a5 5 0 0 1 0 6M19 6a9 9 0 0 1 0 12" />
					</svg>
				) : paused ? (
					<PlayIcon playing={false} />
				) : (
					<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
						<path d="M6 5h4v14H6zM14 5h4v14h-4z" />
					</svg>
				)}
			</IconButton>
			{player ? (
				<IconButton title={t("stopAnswer")} aria-label={t("stopAnswer")} onClick={player.stop}>
					<PlayIcon playing />
				</IconButton>
			) : null}
			{failed ? <output>{t("readFailed")}</output> : null}
		</>
	);
}
