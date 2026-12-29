export const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export type Preset = { name: string } & (
	| { when: "in"; minutes: number }
	| { when: "today" | "tomorrow" | (typeof days)[number]; time: string }
);
export const defaults: Preset[] = [
	{ name: "In 30 minutes", when: "in", minutes: 30 },
	{ name: "In 1 hour", when: "in", minutes: 60 },
	{ name: "This evening", when: "today", time: "18:00" },
	{ name: "Tomorrow morning", when: "tomorrow", time: "09:00" },
	{ name: "Next Monday", when: "Monday", time: "09:00" },
];
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function validPreset(p: Preset) {
	if (!p || typeof p.name !== "string" || !p.name.trim()) return false;
	return p.when === "in"
		? Number.isSafeInteger(p.minutes) && p.minutes > 0 && p.minutes <= 525600
		: (p.when === "today" || p.when === "tomorrow" || days.includes(p.when)) &&
				typeof p.time === "string" &&
				clock.test(p.time);
}

/** Reject nonexistent local times (including the spring DST gap), rather than silently moving them. */
export function customWake(value: string, now: number) {
	const date = new Date(value);
	if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !(date.getTime() > now)) return;
	const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
	if (local.toISOString().slice(0, 16) === value) return date.getTime();
}
export function resolveWake(p: Preset, now: number) {
	if (!validPreset(p)) return;
	if (p.when === "in") return now + p.minutes * 60000;
	const date = new Date(now);
	const offset =
		p.when === "today" ? 0 : p.when === "tomorrow" ? 1 : (days.indexOf(p.when) - date.getDay() + 7) % 7 || 7;
	// Do calendar arithmetic independently of the length of the local day.
	const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + offset));
	return customWake(`${day.toISOString().slice(0, 10)}T${p.time}`, now);
}
export function choices(presets: Preset[], now: number) {
	return presets
		.flatMap((preset, index) => {
			const until = resolveWake(preset, now);
			return until === undefined ? [] : [{ preset, index, until }];
		})
		.sort((a, b) => a.until - b.until);
}

/** A relative duration starts on click. Never roll an expired calendar choice to another day. */
export function pickWake(choice: { preset: Preset; until: number }, now: number) {
	if (choice.preset.when === "in") return resolveWake(choice.preset, now);
	return choice.until > now ? choice.until : undefined;
}
