// A private startUrl room, never a conversation room. No microphone, agent or VoiceMode.
import type { ResolvedVoice } from "../choice.ts";
import { AGENT_AUDIO, parseRoomFrame, type RoomCommand, type RoomEvent } from "./protocol.ts";
import { takeReplay } from "./replay.ts";
import { SpeechChunker } from "./speech-text.ts";

export function sentences(markdown: string) {
	const result: string[] = [];
	for (let line of new SpeechChunker().push(markdown, true)) {
		// Bound even a single unpunctuated paragraph, without cutting surrogate pairs.
		while (line.length > 400) {
			let at = line.lastIndexOf(" ", 400);
			if (at < 160) at = /[\uDC00-\uDFFF]/.test(line[400]!) ? 399 : 400;
			result.push(line.slice(0, at));
			line = line.slice(at).trimStart();
		}
		if (line) result.push(line);
	}
	return result;
}

export class AnswerReader {
	readonly #audio: AudioContext;
	readonly #release: () => void;
	readonly #ended: (failed: boolean) => void;
	#socket?: WebSocket;
	#closed = false;
	#paused = false;
	#next = 0;
	#rate = 0;
	#pending = 0;
	#received = false;
	#waiting = false;
	#id = "";
	#index = 0;
	#timer?: ReturnType<typeof setTimeout>;
	readonly #lines: string[];

	constructor(
		lines: string[],
		address: () => Promise<string>,
		voice: ResolvedVoice,
		ended: (failed: boolean) => void,
		audio = new AudioContext(),
	) {
		this.#audio = audio;
		this.#release = takeReplay();
		this.#ended = ended;
		this.#lines = lines;
		this.#watch();
		addEventListener("pagehide", this.stop);
		void audio.resume().catch(this.#fail);
		void Promise.resolve()
			.then(() => (this.#closed ? undefined : address()))
			.then((path) => {
				if (this.#closed) return;
				const socket = new WebSocket(location.origin.replace(/^http/, "ws") + path);
				this.#socket = socket;
				socket.binaryType = "arraybuffer";
				socket.onclose = socket.onerror = this.#fail;
				socket.onmessage = (event) => {
					if (this.#closed) return;
					try {
						if (event.data instanceof ArrayBuffer) this.#pcm(event.data);
						else this.#event(JSON.parse(event.data), voice);
					} catch {
						this.#fail();
					}
				};
			})
			.catch(this.#fail);
	}

	pause(paused: boolean) {
		if (this.#closed) return;
		this.#paused = paused;
		void (paused ? this.#audio.suspend() : this.#audio.resume()).catch(this.#fail);
		if (!paused) this.#pump();
	}

	#watch() {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(this.#fail, 60000);
	}
	#send(command: RoomCommand) {
		this.#socket!.send(JSON.stringify(command));
	}
	#welcomed = false;
	#event(event: RoomEvent, voice: ResolvedVoice) {
		if (event.type === "error" || event.type === "tts_error") return this.#fail();
		if (event.type === "welcome") {
			if (
				this.#welcomed ||
				event.you.role !== "owner" ||
				event.members.length !== 1 ||
				event.you.connections !== 1 ||
				event.current !== null
			)
				return this.#fail();
			this.#welcomed = true;
			clearTimeout(this.#timer);
			this.#send({ type: "config", ...voice });
			this.#pump();
		} else if (event.type === "tts_start" || event.type === "tts_done") {
			if (!this.#waiting || event.id !== this.#id) return this.#fail();
			if (event.type === "tts_start") {
				this.#rate = event.sampleRate;
			} else {
				if (event.cancelled || !this.#received) return this.#fail();
				clearTimeout(this.#timer);
				this.#waiting = false;
				this.#rate = 0;
				this.#pump();
			}
		}
	}

	// Only one synthesis in flight. Let already scheduled sound drain before asking too far ahead.
	#pump() {
		if (this.#closed || !this.#welcomed || this.#waiting || this.#paused) return;
		const text = this.#lines[this.#index];
		if (text === undefined) {
			if (!this.#pending) this.stop();
			return;
		}
		if (this.#pending && this.#next - this.#audio.currentTime > 4) return;
		this.#id = `read-${this.#index++}`;
		this.#waiting = true;
		this.#received = false;
		this.#watch();
		this.#send({ type: "speak", id: this.#id, text });
	}

	#pcm(data: ArrayBuffer) {
		const frame = parseRoomFrame(new Uint8Array(data));
		if (!frame || frame.kind !== AGENT_AUDIO || frame.id !== this.#id || !this.#rate) return;
		const samples = new Int16Array(frame.pcm.buffer);
		if (!samples.length) return;
		this.#watch();
		this.#received = true;
		const audio = this.#audio;
		const buffer = audio.createBuffer(1, samples.length, this.#rate);
		const channel = buffer.getChannelData(0);
		for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 32768;
		const source = audio.createBufferSource();
		source.buffer = buffer;
		source.connect(audio.destination);
		this.#pending++;
		source.onended = () => {
			this.#pending--;
			this.#pump();
		};
		const when = Math.max(this.#next, audio.currentTime + 0.04);
		source.start(when);
		this.#next = when + buffer.duration;
	}

	#fail = () => this.#finish(true);
	stop = () => this.#finish(false);
	#finish(failed: boolean) {
		if (this.#closed) return;
		this.#closed = true;
		removeEventListener("pagehide", this.stop);
		clearTimeout(this.#timer);
		this.#socket?.close();
		void this.#audio.close().catch(() => {});
		this.#release();
		this.#ended(failed);
	}
}
