import { useState } from "react";
import { createRoot } from "react-dom/client";
import styles from "./picker.module.css";
import { choices, customWake, days, defaults, type Preset, pickWake, validPreset } from "./presets.ts";

const key = "kavii.inbox.snoozePresets.v1";
function loadPresets(): Preset[] {
	try {
		const saved = JSON.parse(localStorage.getItem(key) ?? "null");
		if (Array.isArray(saved) && saved.every(validPreset)) return saved;
	} catch {
		/* Private browsing or malformed storage. */
	}
	return defaults;
}

export function wakeLabel(until: number): string {
	const date = new Date(until);
	return date.toLocaleString(undefined, {
		weekday: "short",
		month: "short",
		day: "numeric",
		year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
		hour: "numeric",
		minute: "2-digit",
	});
}

function describe(p: Preset) {
	if (p.when === "in") return `${p.minutes} min`;
	const day = p.when === "today" ? "Today" : p.when === "tomorrow" ? "Tomorrow" : `Next ${p.when}`;
	return `${day} · ${p.time}`;
}

export function SnoozeSettings() {
	const [presets, setPresets] = useState(loadPresets);
	const [editing, edit] = useState<number>();
	const [error, setError] = useState(false);
	function save(next: Preset[]) {
		try {
			localStorage.setItem(key, JSON.stringify(next));
		} catch {
			setError(true);
			return;
		}
		setPresets(next);
		edit(undefined);
		setError(false);
	}
	return (
		<div className={styles.panel}>
			<p>Saved on this device. Changes won’t affect threads already snoozed.</p>
			{editing === undefined ? (
				<>
					{presets.map((preset, index) => (
						<div className={styles.row} key={`${index}:${preset.name}`}>
							<span>
								{preset.name}
								<small>{describe(preset)}</small>
							</span>
							<button type="button" aria-label={`Edit ${preset.name}`} onClick={() => edit(index)}>
								Edit
							</button>
							<button
								type="button"
								aria-label={`Delete ${preset.name}`}
								onClick={() => save(presets.filter((_, i) => i !== index))}
							>
								Delete
							</button>
						</div>
					))}
					<button type="button" onClick={() => edit(presets.length)}>
						+ Add preset
					</button>
				</>
			) : (
				<PresetEditor
					initial={presets[editing]}
					cancel={() => edit(undefined)}
					save={(preset) => {
						const next = presets.slice();
						next[editing] = preset;
						save(next);
					}}
				/>
			)}
			{error && <p role="alert">Couldn’t save presets. Check this browser’s storage permissions.</p>}
		</div>
	);
}

function PresetEditor({
	initial,
	cancel,
	save,
}: {
	initial: Preset | undefined;
	cancel: () => void;
	save: (p: Preset) => void;
}) {
	const [name, setName] = useState(initial?.name ?? "");
	const [when, setWhen] = useState<Preset["when"]>(initial?.when ?? "in");
	const [minutes, setMinutes] = useState(initial?.when === "in" ? String(initial.minutes) : "30");
	const [time, setTime] = useState(initial && initial.when !== "in" ? initial.time : "09:00");
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				e.stopPropagation();
				const preset: Preset =
					when === "in"
						? { name: name.trim(), when, minutes: Number(minutes) }
						: { name: name.trim(), when, time };
				if (validPreset(preset)) save(preset);
			}}
		>
			<label>
				Name
				<input
					required
					maxLength={64}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="After lunch"
				/>
			</label>
			<div className={styles.row}>
				<label>
					When
					<select value={when} onChange={(e) => setWhen(e.target.value as Preset["when"])}>
						<option value="in">In</option>
						<option value="today">Today</option>
						<option value="tomorrow">Tomorrow</option>
						{days.map((day) => (
							<option key={day} value={day}>
								Next {day}
							</option>
						))}
					</select>
				</label>
				{when === "in" ? (
					<label>
						Minutes
						<input
							type="number"
							required
							min="1"
							max="525600"
							value={minutes}
							onChange={(e) => setMinutes(e.target.value)}
						/>
					</label>
				) : (
					<label>
						Local time
						<input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
					</label>
				)}
			</div>
			<div className={styles.row}>
				<button type="button" onClick={cancel}>
					Cancel
				</button>
				<button type="submit" disabled={!name.trim()}>
					Save preset
				</button>
			</div>
		</form>
	);
}

function Picker({ done }: { done: (until?: number) => void }) {
	const [settings, showSettings] = useState(false);
	const [menu, showMenu] = useState(() => choices(loadPresets(), Date.now()));
	const [error, setError] = useState("");
	function refresh() {
		showMenu(choices(loadPresets(), Date.now()));
	}
	return (
		<div className={styles.panel}>
			<div className={styles.row}>
				<strong>{settings ? "Snooze presets" : "Snooze until"}</strong>
				<button
					type="button"
					onClick={() => {
						if (settings) {
							refresh();
							showSettings(false);
						} else done();
					}}
				>
					{settings ? "Back" : "Cancel"}
				</button>
			</div>
			{settings ? (
				<SnoozeSettings />
			) : (
				<>
					{menu.map((choice) => (
						<button
							key={choice.index}
							className={styles.option}
							type="button"
							onClick={() => {
								const until = pickWake(choice, Date.now());
								if (until) done(until);
								else {
									refresh();
									setError("That time has passed. Choose another time.");
								}
							}}
						>
							<span>{choice.preset.name}</span>
							<small>{wakeLabel(choice.until)}</small>
						</button>
					))}
					<form
						onSubmit={(e) => {
							e.preventDefault();
							const until = customWake(String(new FormData(e.currentTarget).get("wake")), Date.now());
							if (until) done(until);
							else setError("Choose a valid future time in your time zone.");
						}}
					>
						<div className={styles.row}>
							<label>
								Custom date and time
								<input type="datetime-local" name="wake" required onChange={() => setError("")} />
							</label>
							<button type="submit">Snooze</button>
						</div>
						{error && <p role="alert">{error}</p>}
					</form>
					<button
						type="button"
						onClick={() => {
							setError("");
							showSettings(true);
						}}
					>
						Edit presets
					</button>
				</>
			)}
		</div>
	);
}

/** A native modal keeps keyboard focus here even when opened by a transient rail menu. */
export function pickSnooze(): Promise<number | undefined> {
	const dialog = document.createElement("dialog");
	dialog.className = styles.dialog;
	dialog.setAttribute("aria-label", "Snooze thread");
	document.body.append(dialog);
	const root = createRoot(dialog);
	return new Promise((resolve) => {
		dialog.onclose = () => {
			root.unmount();
			dialog.remove();
			resolve(dialog.returnValue ? Number(dialog.returnValue) : undefined);
		};
		root.render(<Picker done={(until) => dialog.close(until?.toString())} />);
		dialog.showModal();
	});
}
