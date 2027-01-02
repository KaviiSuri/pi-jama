import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { playSample, stopSample } from "../page-fetch.ts";
import { startEngine } from "../start.ts";
import type { DuplexClient } from "../voice/duplex-contract.ts";
import { VoiceEngine } from "../voice/engine.ts";
import { AnswerReader, sentences } from "../voice/reader.ts";
import { replayBlocksInput, replaying } from "../voice/replay.ts";

function install(t: TestContext, target: object, key: string, value: unknown) {
	const original = Object.getOwnPropertyDescriptor(target, key);
	Object.defineProperty(target, key, { configurable: true, value });
	t.after(() => {
		if (original) Object.defineProperty(target, key, original);
		else Reflect.deleteProperty(target, key);
	});
}

function setup(t: TestContext, initialOutput = "Speaker") {
	const engine = new VoiceEngine(
		{ address: async () => "/room" },
		() => undefined,
		() => ({ voice: "", speed: 1 }),
		() => {},
		() => false,
	);
	t.after(() => engine.stop());
	const session = Object.assign(new EventTarget(), { type: "auto" });
	install(t, navigator, "audioSession", session);
	let toggle: ((event: { isActivating: boolean }) => void) | null = null;
	install(t, navigator, "mediaSession", {
		setMicrophoneActive() {},
		setActionHandler(action: string, handler: typeof toggle) {
			if (action === "togglemicrophone") toggle = handler;
		},
	});
	const tracks: Array<EventTarget & { readyState: string; muted: boolean }> = [];
	const devices = Object.assign(new EventTarget(), {
		enumerateDevices: async () => [{ kind: "audiooutput", deviceId: "default", label: initialOutput }],
		getUserMedia: async () => {
			const track = Object.assign(new EventTarget(), {
				readyState: "live",
				enabled: true,
				muted: false,
				applyConstraints: async () => {},
				getSettings: () => ({}),
				stop() {
					this.readyState = "ended";
				},
			});
			tracks.push(track);
			return { getAudioTracks: () => [track], getTracks: () => [track] };
		},
	});
	install(t, navigator, "mediaDevices", devices);
	const page = new EventTarget();
	install(t, globalThis, "document", page);
	install(t, globalThis, "addEventListener", page.addEventListener.bind(page));
	install(t, globalThis, "removeEventListener", page.removeEventListener.bind(page));
	install(t, globalThis, "location", { origin: "https://example.invalid" });
	const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1 } });
	type Processor = { onaudioprocess: ((event: unknown) => void) | null };
	let input: Processor;
	let reads = 0;
	const samples = {
		inputBuffer: {
			sampleRate: 48000,
			getChannelData() {
				reads++;
				return new Float32Array(1024);
			},
		},
	};
	install(
		t,
		globalThis,
		"AudioContext",
		class {
			state = "running";
			sampleRate = 48000;
			createMediaStreamSource() {
				return {
					...node(),
					connect(processor: Processor) {
						input = processor;
					},
				};
			}
			createBuffer = () => ({});
			createBufferSource = () => ({ ...node(), start() {} });
			createGain = node;
			createScriptProcessor = node;
			async resume() {}
			async close() {}
		},
	);
	let frames = 0;
	install(
		t,
		globalThis,
		"WebSocket",
		class {
			static OPEN = 1;
			readyState = 1;
			send(data: unknown) {
				if (data instanceof Int16Array) frames++;
			}
			close() {}
		},
	);
	return {
		engine,
		tracks,
		devices,
		session,
		toggle(active: boolean) {
			assert.ok(toggle);
			toggle({ isActivating: active });
		},
		callback() {
			const process = input.onaudioprocess;
			assert.ok(process);
			return () => process(samples);
		},
		counts: () => ({ reads, frames }),
	};
}

for (const when of ["at startup", "while listening"]) {
	it(`streams the replacement microphone after switching to headphones ${when}`, async (t) => {
		const { engine, tracks, devices, callback, counts } = setup(t, when === "at startup" ? "Headphones" : "Speaker");
		await engine.start();
		await setImmediate();
		if (when === "while listening") {
			assert.equal(tracks.length, 1);
			devices.enumerateDevices = async () => [{ kind: "audiooutput", deviceId: "default", label: "Headphones" }];
			devices.dispatchEvent(new Event("devicechange"));
			await setImmediate();
		}
		assert.deepEqual(
			tracks.map((t) => t.readyState),
			["ended", "live"],
		);
		const process = callback();
		process();
		assert.deepEqual(counts(), { reads: 1, frames: 1 });
		tracks[1]!.muted = true;
		process();
		assert.deepEqual(counts(), { reads: 1, frames: 1 });
	});
}

it("releases duplex on permission denial and allows a fresh start", async (t) => {
	const { engine, session, devices } = setup(t);
	const capture = devices.getUserMedia;
	devices.getUserMedia = async () => {
		throw new DOMException("Denied", "NotAllowedError");
	};
	const start = engine.start({ duplex: true });
	assert.equal(session.type, "play-and-record");
	await start;
	assert.equal(engine.phase, "error");
	assert.equal(engine.running, false);
	assert.equal(session.type, "auto");
	devices.getUserMedia = capture;
	await engine.start();
	assert.ok(engine.running);
});

it("ignores a duplicate start and stops a late microphone without touching its replacement", async (t) => {
	const { engine, tracks, devices, callback, counts } = setup(t);
	const capture = devices.getUserMedia;
	const permission = Promise.withResolvers<void>();
	devices.getUserMedia = async () => {
		await permission.promise;
		return capture();
	};
	const first = engine.start();
	const duplicate = engine.start();
	engine.stop();
	devices.getUserMedia = capture;
	await engine.start();
	permission.resolve();
	await Promise.all([first, duplicate]);
	await setImmediate();
	assert.deepEqual(
		tracks.map((t) => t.readyState),
		["live", "ended"],
	);
	const process = callback();
	process();
	assert.deepEqual(counts(), { reads: 1, frames: 1 });
});

it("keeps standalone duplex active when the page becomes hidden", async (t) => {
	const { engine, session, callback, counts } = setup(t);
	await engine.start({ duplex: true });
	await setImmediate();
	Object.assign(document, { hidden: true, visibilityState: "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	assert.ok(engine.running);
	assert.equal(session.type, "play-and-record");
	callback()();
	assert.deepEqual(counts(), { reads: 1, frames: 1 });
	engine.stop();
	assert.equal(session.type, "auto");
});

for (const exposesState of [false, true]) {
	it(`requires manual unmute after headset activation ${exposesState ? "with" : "without"} audio session state`, async (t) => {
		const { engine, session, tracks, toggle, callback, counts } = setup(t);
		if (exposesState) Object.assign(session, { state: "active" });
		await engine.start({ duplex: true });
		await setImmediate();
		const track = tracks[0]!;
		const old = callback();
		toggle(false);
		track.muted = true;
		track.dispatchEvent(new Event("mute"));
		assert.ok(engine.muted);
		assert.equal(session.type, exposesState ? "auto" : "play-and-record");
		toggle(true);
		track.muted = false;
		track.dispatchEvent(new Event("unmute"));
		old();
		assert.ok(engine.muted);
		assert.deepEqual(counts(), { reads: 0, frames: 0 });
		toggle(true);
		old();
		assert.ok(engine.muted);
		assert.deepEqual(counts(), { reads: 0, frames: 0 });
		assert.equal(engine.inputRequested, false);
		engine.setMuted(false);
		const fresh = callback();
		fresh();
		assert.ok(!engine.muted);
		assert.deepEqual(counts(), { reads: 1, frames: 1 });
		engine.stop();
		fresh();
		assert.deepEqual(counts(), { reads: 1, frames: 1 });
		assert.equal(session.type, "auto");
		assert.deepEqual(
			tracks.map((t) => t.readyState),
			["ended"],
		);
	});
}

it("unlocks each sample in the tap but plays only the latest response", async (t) => {
	const first = Promise.withResolvers<Response>();
	const started: string[] = [];
	let resumes = 0;
	let closed = 0;
	t.after(stopSample);
	install(t, globalThis, "localStorage", { getItem: () => null });
	const fetchSample = t.mock.fn(async () => new Response("second"));
	fetchSample.mock.mockImplementationOnce(() => first.promise);
	install(t, globalThis, "fetch", fetchSample);
	install(
		t,
		globalThis,
		"AudioContext",
		class {
			async resume() {
				resumes++;
			}
			async close() {
				closed++;
			}
			async decodeAudioData(bytes: ArrayBuffer) {
				return new TextDecoder().decode(bytes);
			}
			createBufferSource() {
				return {
					buffer: "",
					connect() {},
					start() {
						started.push(this.buffer);
					},
					stop() {},
				};
			}
		},
	);
	playSample({ voice: "one", speed: 1 });
	assert.equal(resumes, 1);
	playSample({ voice: "two", speed: 1 });
	assert.equal(resumes, 2);
	assert.equal(closed, 1);
	first.resolve(new Response("late"));
	await setImmediate();
	assert.deepEqual(started, ["second"]);
	stopSample();
	assert.equal(closed, 2);
});

it("ignores a stopped audio session when another one starts", async (t) => {
	const sessions: { signal: AbortSignal; client: DuplexClient }[] = [];
	const room = Promise.withResolvers<string>();
	const engine = new VoiceEngine(
		{ address: () => room.promise },
		() => undefined,
		() => ({ voice: "", speed: 1 }),
		() => {},
		() => false,
		undefined,
		{
			openDuplex: (signal) => ({
				muted: false,
				inputRequested: true,
				speaking: false,
				echoCancellation: true,
				policyGuard: () => () => {},
				dispatch() {},
				async start(client) {
					sessions.push({ signal, client });
				},
			}),
			async preview() {
				assert.fail("unexpected preview");
			},
		},
	);
	t.after(() => engine.stop());
	const page = new EventTarget();
	install(t, globalThis, "document", page);
	install(t, globalThis, "addEventListener", page.addEventListener.bind(page));
	install(t, globalThis, "removeEventListener", page.removeEventListener.bind(page));
	await engine.start();
	engine.stop();
	await engine.start();
	const [old, current] = sessions;
	assert.ok(old?.signal.aborted);
	assert.ok(current && !current.signal.aborted);
	old.client.emit({ type: "blocked" });
	assert.equal(engine.audioBlocked, false);
	current.client.emit({ type: "blocked" });
	assert.equal(engine.audioBlocked, true);
	old.client.emit({ type: "ready" });
	assert.equal(engine.audioBlocked, true);
	current.client.emit({ type: "ready" });
	assert.equal(engine.audioBlocked, false);
});

function privateRoom(t: TestContext) {
	const { tracks, callback } = setup(t);
	let frames = 0;
	const sent: unknown[] = [];
	const urls: string[] = [];
	let receive: (data: string | ArrayBuffer) => void = () => assert.fail("room not connected");
	let closed = 0;
	install(
		t,
		globalThis,
		"WebSocket",
		class {
			static OPEN = 1;
			readyState = 1;
			onmessage?: (event: { data: string | ArrayBuffer }) => void;
			constructor(url: string) {
				urls.push(url);
				receive = (data) => this.onmessage?.({ data });
			}
			send(data: string | Int16Array) {
				if (typeof data !== "string") {
					frames++;
					return;
				}
				sent.push(JSON.parse(data));
			}
			close() {
				closed++;
			}
		},
	);
	return {
		tracks,
		sent,
		callback,
		frames: () => frames,
		urls,
		closed: () => closed,
		event: (event: object) => receive(event instanceof ArrayBuffer ? event : JSON.stringify(event)),
	};
}

for (const speaks of [true, false]) {
	it(`carries ${speaks ? "Voice" : "Dictate"} across the first send, keeping capture and queued words`, async (t) => {
		const r = privateRoom(t);
		const submissions: string[] = [];
		const later: string[] = [];
		const engine = startEngine({
			address: async () => "/start?ticket=test",
			run: () => assert.fail("no conversation yet"),
			changed: () => {},
			settings: () => ({ voice: "qwen-lumi", speed: 1 }),
			submit(text) {
				submissions.push(text);
			},
		});
		engine.speaks = speaks;
		t.after(() => engine.stop());
		await engine.start({ duplex: true, trusted: true });
		await setImmediate();
		assert.deepEqual(r.urls, [
			speaks ? "wss://example.invalid/start?ticket=test" : "wss://example.invalid/start?ticket=test&quiet=1",
		]);
		r.event({ type: "interim", text: "first" });
		assert.deepEqual(submissions, []);
		r.event({ type: "final", text: "first message", ms: 20 });
		r.event({ type: "final", text: "on the way", ms: 10 });
		await setImmediate();
		assert.deepEqual(submissions, ["first message"]);
		assert.equal(engine.running, true);
		assert.equal(r.tracks[0]?.readyState, "live");
		const answer = { role: "assistant", timestamp: 42, content: [{ type: "text", text: "Hello **world**." }] };
		const view = { entries: [{ id: 1, model: [answer] }], docs: {} };
		engine.moveTo({
			room: { address: () => assert.fail("existing room stays open") },
			chat: () => ({
				chatMode: false,
				agentName: "Pi",
				send: async (text) => {
					later.push(text);
				},
				stop: async () => ({ restored: [] }),
				run: async (call) => ({ kind: "done", value: await call(BACKGROUND_CONTEXT) }),
				view: { watch: async () => ({ value: view, start() {} }) } as never,
			}),
			settings: () => ({ voice: "qwen-lumi", speed: 1 }),
			onChange: () => {},
		});
		await setImmediate();
		assert.deepEqual(later, ["on the way"]);
		assert.deepEqual(r.sent, speaks ? [{ type: "speak", id: "42-0", text: "Hello world." }] : []);
		assert.equal(r.closed(), 0);
		assert.equal(r.tracks.length, 1);
		assert.equal(engine.speaks, speaks);
		assert.equal(engine.running, true);
		engine.stop();
		assert.equal(r.closed(), 1);
		assert.equal(r.tracks[0]?.readyState, "ended");
	});
}

it("streams only cleaned agent text in a private room, pauses the queue and finishes after the final audio", async (t) => {
	const r = privateRoom(t);
	const lines = sentences("## Hello **there**. See [this](https://example.org).\n```js\nalert(42)\n```\n| a | b |");
	assert.deepEqual(lines, ["Hello there.", "See this."]);
	const voice = { voice: "qwen-lumi", language: "en", speed: 1.1 };
	const ends: boolean[] = [];
	const sources: { onended?: () => void }[] = [];
	const states: string[] = [];
	const audio = {
		currentTime: 0,
		resume: async () => states.push("play"),
		suspend: async () => states.push("pause"),
		close: async () => states.push("close"),
		createBuffer: () => ({ duration: 0.1, getChannelData: () => new Float32Array(1) }),
		createBufferSource: () => {
			const source = { start() {}, connect() {}, onended: undefined };
			sources.push(source);
			return source;
		},
	} as unknown as AudioContext;
	const player = new AnswerReader(
		lines,
		async () => "/start",
		voice,
		(failed) => ends.push(failed),
		audio,
	);
	t.after(player.stop);
	await setImmediate();
	assert.deepEqual(r.urls, ["wss://example.invalid/start"]);
	r.event({ type: "welcome", you: { role: "owner", connections: 1 }, members: [{}], current: null });
	assert.deepEqual(r.sent, [
		{ type: "config", ...voice },
		{ type: "speak", id: "read-0", text: lines[0] },
	]);
	const stream = (id: string) => {
		r.event({ type: "tts_start", id, sampleRate: 24000 });
		r.event(Uint8Array.from([1, id.length, ...Buffer.from(id), 1, 0]).buffer);
	};
	stream("read-0");
	assert.equal(sources.length, 1, "PCM plays before tts_done");
	player.pause(true);
	r.event({ type: "tts_done", id: "read-0", cancelled: false });
	assert.equal(r.sent.length, 2);
	player.pause(false);
	assert.deepEqual(r.sent[2], { type: "speak", id: "read-1", text: lines[1] });
	stream("read-1");
	r.event({ type: "tts_done", id: "read-1", cancelled: false });
	sources[0]?.onended?.();
	assert.deepEqual(ends, []);
	sources[1]?.onended?.();
	assert.deepEqual(ends, [false]);
	assert.deepEqual(states, ["play", "pause", "play", "close"]);
	assert.equal(r.closed(), 1);
	assert.equal(r.tracks.length, 0);
});

it("stops a reader before its address arrives without opening the socket", async (t) => {
	const r = privateRoom(t);
	const address = Promise.withResolvers<string>();
	const ended: boolean[] = [];
	const player = new AnswerReader(
		["Hello"],
		() => address.promise,
		{ voice: "test", speed: 1 },
		(failed) => ended.push(failed),
	);
	player.stop();
	address.resolve("/start");
	await setImmediate();
	assert.deepEqual([r.urls, ended], [[], [false]]);
});

it("bounds long paragraphs without splitting a Unicode character", () => {
	const text = `${"a".repeat(399)}😀${"x".repeat(2000)}`;
	const chunks = sentences(text);
	assert.ok(chunks.every((chunk) => chunk.length <= 400 && chunk.isWellFormed()));
	assert.equal(chunks.join(""), text);
});

for (const speaks of [true, false]) {
	it(`Read aloud takes priority during ${speaks ? "Voice" : "Dictate"} without sending echo or changing mute`, async (t) => {
		let now = Date.now();
		t.mock.method(Date, "now", () => now);
		// Advance past any prior reader’s echo guard.
		while (replayBlocksInput() && !replaying()) now += 500;
		const room = privateRoom(t);
		const messages: string[] = [];
		const engine = startEngine({
			address: async () => "/start",
			run: () => assert.fail(),
			changed: () => {},
			settings: () => ({ voice: "test", speed: 1 }),
			submit: (text) => messages.push(text),
		});
		engine.speaks = speaks;
		await engine.start({ duplex: true, trusted: true });
		try {
			await setImmediate();
			const input = room.callback();
			input();
			assert.equal(room.frames(), 1);
			const pending = Promise.withResolvers<string>();
			const player = new AnswerReader(
				["playback"],
				() => pending.promise,
				{ voice: "test", speed: 1 },
				() => {},
			);
			t.after(player.stop);
			assert.equal(replaying(), true);
			assert.equal(engine.muted, false);
			input();
			room.event({ type: "speech_start" });
			room.event({ type: "final", text: "playback", ms: 2 });
			assert.deepEqual(messages, []);
			assert.equal(room.frames(), 1);
			assert.equal(engine.running, true);
			engine.setMuted(true);
			player.stop();
			assert.equal(engine.muted, true);
			assert.equal(replaying(), false);
			engine.setMuted(false);
			const resumed = room.callback();
			now += 490;
			resumed();
			assert.equal(room.frames(), 1);
			now += 100;
			resumed();
			assert.equal(room.frames(), 2);
			room.event({ type: "final", text: "late playback", ms: 1 });
			assert.deepEqual(messages, []);
			room.event({ type: "speech_start" });
			room.event({ type: "final", text: "my words", ms: 1 });
			await setImmediate();
			assert.deepEqual(messages, ["my words"]);
			assert.equal(room.tracks.length, 1);
			assert.equal(engine.running, true);
			assert.equal(engine.speaks, speaks);
		} finally {
			engine.stop();
		}
	});
}

it("releases replay focus on a failed reader", async (t) => {
	setup(t);
	const failed = Promise.withResolvers<boolean>();
	new AnswerReader(
		["test"],
		async () => {
			throw Error("no room");
		},
		{ voice: "test", speed: 1 },
		failed.resolve,
	);
	assert.equal(await failed.promise, true);
	assert.equal(replaying(), false);
});
