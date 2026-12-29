import { Menu, Popover, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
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

function menuTime(until: number) {
	const date = new Date(until);
	const today = date.toDateString() === new Date().toDateString();
	return date.toLocaleString(undefined, {
		...(today ? {} : { month: "short", day: "numeric" }),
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

// A rail action runs inside a short-lived menu, and task cards live in another
// plugin bundle. Keep one menu on the page and capture the item's position now.
const chooseEvent = "kavii.inbox.choose-time";
type Request = { anchor: { getBoundingClientRect: () => DOMRect }; done: (until?: number) => void };
export function pickSnooze(element?: HTMLElement): Promise<number | undefined> {
	const rect = element?.getBoundingClientRect() ?? new DOMRect(12, 12);
	const anchor = { getBoundingClientRect: () => (element?.isConnected ? element.getBoundingClientRect() : rect) };
	return new Promise((resolve) => {
		requestAnimationFrame(() =>
			window.dispatchEvent(new CustomEvent<Request>(chooseEvent, { detail: { anchor, done: resolve } })),
		);
	});
}
export function SnoozeMenu() {
	const [request, setRequest] = useState<Request>();
	useEffect(() => {
		const receive = (event: Event) => setRequest((event as CustomEvent<Request>).detail);
		window.addEventListener(chooseEvent, receive);
		return () => window.removeEventListener(chooseEvent, receive);
	}, []);
	if (!request) return null;
	return (
		<TimeChoices
			anchor={request.anchor}
			done={(until) => {
				setRequest(undefined);
				request.done(until);
			}}
		/>
	);
}
function TimeChoices({ anchor, done }: Request) {
	const { open, onOpenChange, ...link } = usePopup();
	const [view, setView] = useState<"choices" | "custom" | "settings">("choices");
	const [menu, refresh] = useState(() => choices(loadPresets(), Date.now()));
	const [error, setError] = useState("");
	useEffect(() => {
		onOpenChange(true);
	}, [onOpenChange]);
	useEffect(() => {
		if (!open) return;
		const cancel = () => done();
		window.addEventListener("popstate", cancel);
		return () => window.removeEventListener("popstate", cancel);
	}, [done, open]);
	const popup = {
		...link,
		open,
		onOpenChange: (next: boolean) => {
			if (!next) done();
		},
	};
	if (view !== "choices")
		return (
			<Popover.Root popup={popup}>
				<Popover.Portal>
					<Popover.Positioner anchor={anchor} align="start" sideOffset={4}>
						<Popover.Popup
							className={styles.editor}
							aria-label={view === "custom" ? "Custom date and time" : "Snooze presets"}
						>
							<div className={styles.panel}>
								<div className={styles.row}>
									<strong>{view === "custom" ? "Snooze until" : "Snooze presets"}</strong>
									<button
										type="button"
										onClick={() => {
											refresh(choices(loadPresets(), Date.now()));
											setView("choices");
											setError("");
										}}
									>
										Back
									</button>
								</div>
								{view === "settings" ? (
									<SnoozeSettings />
								) : (
									<form
										onSubmit={(e) => {
											e.preventDefault();
											const until = customWake(
												String(new FormData(e.currentTarget).get("wake")),
												Date.now(),
											);
											if (until) done(until);
											else setError("Choose a valid future time in your time zone.");
										}}
									>
										<label>
											Custom date and time
											<input type="datetime-local" name="wake" required onChange={() => setError("")} />
										</label>
										{error && <p role="alert">{error}</p>}
										<button type="submit">Snooze</button>
									</form>
								)}
							</div>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		);
	return (
		<Menu.Root popup={popup}>
			<Menu.Portal>
				<Menu.Positioner anchor={anchor} align="start" sideOffset={4}>
					<Menu.Popup className={styles.menu} aria-label="Snooze until" data-snooze-menu="">
						{error && <p role="alert">{error}</p>}
						{menu.map((choice) => (
							<Menu.Item
								key={choice.index}
								closeOnClick={false}
								title={`${choice.preset.name} · ${wakeLabel(choice.until)}`}
								onClick={() => {
									const until = pickWake(choice, Date.now());
									if (until) done(until);
									else {
										refresh(choices(loadPresets(), Date.now()));
										setError("That time has passed. Choose another time.");
									}
								}}
							>
								<span className={styles.choice}>
									<span>{choice.preset.name}</span>
									<span className={styles.time}>{menuTime(choice.until)}</span>
								</span>
							</Menu.Item>
						))}
						{menu.length > 0 && <Menu.Separator />}
						<Menu.Item
							closeOnClick={false}
							onClick={() => {
								setError("");
								setView("custom");
							}}
						>
							Custom date and time…
						</Menu.Item>
						<Menu.Item closeOnClick={false} onClick={() => setView("settings")}>
							Edit presets…
						</Menu.Item>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
