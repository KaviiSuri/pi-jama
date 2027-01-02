// Output focus on this page only. Explicit playback has its own room and audio
// context, so the call's echo detector can't hear its reference. Block capture
// upstream of preroll and STT, including the same half-second tail as live TTS.
let owner: object | undefined;
let quietUntil = 0;
const calls = new Set<() => void>();

export const replaying = () => owner !== undefined;
export const replayBlocksInput = () => replaying() || Date.now() < quietUntil;

export function onReplay(signal: AbortSignal, yieldAudio: () => void) {
	calls.add(yieldAudio);
	signal.addEventListener("abort", () => calls.delete(yieldAudio), { once: true });
	if (replaying()) yieldAudio();
}

/** Held through pause; only the current reader can release the call. */
export function takeReplay() {
	const mine = {};
	owner = mine;
	for (const yieldAudio of calls) yieldAudio();
	return () => {
		if (owner !== mine) return;
		owner = undefined;
		quietUntil = Date.now() + 500;
	};
}
