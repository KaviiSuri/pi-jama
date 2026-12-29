import { Modal } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { LocationPicker } from "@earendil-works/pi-roam/v1/web/sessions";
import { useId, useState } from "react";
import { textures } from "./bloub/textures.ts";
import { type Appearance, messages } from "./contract.ts";
import styles from "./studio.module.css";

const colors = new Map(
	Object.entries({
		pink: "#e152b0",
		purple: "#8b5cf6",
		blue: "#3b93f0",
		turquoise: "#2fbfa0",
		green: "#3ecf8e",
		amber: "#f0b429",
		orange: "#f08a24",
		red: "#e8483f",
		brown: "#8b5e3c",
		cream: "#f1efe9",
		gray: "#a3a3a3",
		ink: "#25232e",
	}),
);
const shapes = [
	"jellyfish",
	"ghost",
	"octopus",
	...[...textures.keys()].filter((id) => !["jellyfish", "ghost", "octopus"].includes(id)),
];
const faces = ["neutral", "happy", "curious", "attentive", "proud", "wink", "sleepy"];
const pick = (ids: string[]) => ids[Math.floor(Math.random() * ids.length)]!;
export function randomLook(): Appearance {
	return { shape: pick(shapes), color: pick([...colors.keys()]), face: pick(faces) };
}

// Sample Bloub's tint ramp (bloub/LICENSE) once per palette entry. SVG interpolates
// between samples, so differently coloured avatars share one decoded WebP.
function channel(byte: number) {
	const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	return Array.from({ length: 33 }, (_, i) => {
		const gray = i / 32;
		const shade = Math.min(1, linear(byte / 255) * (linear(gray) / linear(0.55)) ** 0.6);
		const v = shade + (1 - shade) * 0.08 * Math.max(0, (gray - 0.55) / 0.45) ** 2;
		const srgb = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
		return (srgb ** 1.18).toFixed(4);
	}).join(" ");
}
const ramps = new Map(
	[...colors].map(([id, hex]) => [id, [1, 3, 5].map((i) => channel(Number.parseInt(hex.slice(i, i + 2), 16)))]),
);

type State = "idle" | "working" | "needs" | "paused";
function Eyes({ face, tiny }: { face: string; tiny: boolean }) {
	const width = tiny ? 7 : 5;
	return (
		<g className={styles.eyes} stroke="currentColor" strokeLinecap="round" strokeWidth={width} fill="none">
			{[-1, 1].map((side) => {
				const x = side * 9;
				if (face === "happy" || (face === "wink" && side === 1))
					return <path key={side} d={`M${x - 4} 2 q4 -10 8 0`} strokeWidth={width * 0.75} />;
				if (face === "sleepy") return <path key={side} d={`M${x - 4} 1 q4 3 8 0`} strokeWidth={width * 0.65} />;
				const h = face === "attentive" ? 7 : face === "curious" ? 5 + side * 2 : 5;
				const tilt = face === "proud" ? side * 2 : 0;
				return <path key={side} d={`M${x + tilt} ${-h} L${x} ${h}`} />;
			})}
		</g>
	);
}

export function Avatar({ look, size, state }: { look: Appearance; size: number; state: State }) {
	const id = useId();
	const [r, g, b] = ramps.get(look.color) ?? ramps.get("pink")!;
	const y = look.shape === "droplet" || look.shape === "triangle" ? 57 : look.shape === "octopus" ? 46 : 50;
	return (
		<svg
			className={styles.avatar}
			data-state={state}
			aria-hidden="true"
			width={size}
			height={size}
			viewBox="9 9 82 82"
		>
			<defs>
				<filter id={id} colorInterpolationFilters="sRGB">
					<feComponentTransfer>
						<feFuncR type="table" tableValues={r} />
						<feFuncG type="table" tableValues={g} />
						<feFuncB type="table" tableValues={b} />
						<feFuncA
							type="table"
							tableValues="0 0 .08 .15 .2 .25 .3 .35 .4 .45 .5 .55 .6 .65 .7 .75 .8 .85 .9 .95 1"
						/>
					</feComponentTransfer>
				</filter>
			</defs>
			<g className={styles.body} color={look.color === "cream" || look.color === "amber" ? "#311e28" : "white"}>
				<image
					width="100"
					height="100"
					href={textures.get(look.shape) ?? textures.get("jellyfish")}
					filter={`url(#${id})`}
				/>
				<g transform={`translate(50 ${y}) rotate(${look.face === "curious" ? -10 : 0})`}>
					<Eyes face={state === "paused" ? "sleepy" : look.face} tiny={size < 48} />
				</g>
			</g>
			{state === "needs" && (
				<g>
					<circle cx="78" cy="23" r="11" fill="#ffbd43" />
					<path d="M78 17v6m0 5v.1" stroke="#402000" strokeWidth="3.5" strokeLinecap="round" />
				</g>
			)}
			{state === "working" && (
				<g className={styles.orbit}>
					<circle cx="50" cy="14" r="4" fill="currentColor" />
					<circle cx="39" cy="16" r="3" fill="currentColor" opacity=".6" />
				</g>
			)}
		</svg>
	);
}

type Draft = { name: string; job: string; look: Appearance; folder?: Location };
type Props = { workspace?: WorkspaceId; initial?: Draft; onSave: (draft: Draft) => Promise<void>; onClose: () => void };
export function Studio({ workspace, initial, onSave, onClose }: Props) {
	const [folder, setFolder] = useState<Location | null>(null);
	const [look, setLook] = useState(initial?.look ?? { shape: "jellyfish", color: "pink", face: "happy" });
	const [name, setName] = useState(initial?.name ?? "");
	const [job, setJob] = useState(initial?.job ?? "");
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const title = initial ? "Edit bot" : "New bot";
	async function save() {
		if (saving) return;
		if (!name.trim() || !job.trim()) return setError("Enter a name and a job for your bot.");
		if (job.trim().length > 50_000) return setError("Shorten the job to 50,000 characters or fewer.");
		setError("");
		setSaving(true);
		try {
			await onSave({ name: name.trim(), job: job.trim(), look, ...(folder ? { folder } : {}) });
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "Could not save the bot. Try again.");
			setSaving(false);
			return;
		}
		onClose();
	}
	function choices(key: keyof Appearance, label: string, options: string[]) {
		return (
			<fieldset className={styles.group}>
				<legend>{label}</legend>
				<div data-options={key}>
					{options.map((id) => (
						<button
							key={id}
							type="button"
							title={id}
							aria-label={id}
							aria-pressed={look[key] === id}
							onClick={() => setLook({ ...look, [key]: id })}
						>
							{key === "color" ? (
								<span style={{ backgroundColor: colors.get(id) }} />
							) : (
								<Avatar look={{ ...look, [key]: id }} size={30} state="idle" />
							)}
						</button>
					))}
				</div>
			</fieldset>
		);
	}
	return (
		<Modal.Root
			open
			onOpenChange={(open) => {
				if (!open && !saving) onClose();
			}}
		>
			<Modal.Portal>
				<Modal.Backdrop variant="blur" />
				<Modal.Viewport>
					<Modal.Popup className={styles.studio} aria-label={title}>
						<form
							onSubmit={(e) => {
								e.preventDefault();
								void save();
							}}
						>
							<h2>{title}</h2>
							<fieldset disabled={saving}>
								<div className={styles.preview}>
									<Avatar look={look} size={154} state="idle" />
									<button type="button" onClick={() => setLook(randomLook())}>
										Surprise me
									</button>
								</div>
								<div className={styles.controls}>
									<label>
										Name
										<input
											required
											maxLength={128}
											value={name}
											placeholder="Maya"
											onChange={(e) => setName(e.currentTarget.value)}
										/>
									</label>
									<label>
										Job
										<textarea
											required
											rows={3}
											maxLength={50000}
											value={job}
											placeholder="Watch flight prices to Tokyo and tell me when they drop."
											onChange={(e) => setJob(e.currentTarget.value)}
										/>
									</label>
									{workspace && (
										<fieldset className={styles.folder}>
											<legend>Working folder</legend>
											{folder ? (
												<button type="button" onClick={() => setFolder(null)}>
													Use a new folder instead
												</button>
											) : (
												<span>New folder under ~/Bots</span>
											)}
											<LocationPicker
												workspace={workspace}
												value={folder}
												onChange={setFolder}
												look="pill"
												empty={messages.message("choose")}
											/>
										</fieldset>
									)}
									{choices("shape", "Shape", shapes)}
									{choices("color", "Colour", [...colors.keys()])}
									{choices("face", "Face", faces)}
								</div>
							</fieldset>
							{error && <div role="alert">{error}</div>}
							<footer>
								<button type="button" disabled={saving} onClick={onClose}>
									Cancel
								</button>
								<button type="submit" disabled={saving}>
									{saving ? "Saving…" : initial ? "Save changes" : "Create bot"}
								</button>
							</footer>
						</form>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
