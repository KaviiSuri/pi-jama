const DAY = 86400000;
export const shift = (date: string, n: number) =>
	new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
export function stats(days: readonly string[], today: string) {
	const dates = [...new Set(days.filter((d) => d <= today))].sort();
	let last = "",
		run = 0,
		best = 0;
	for (const day of dates) {
		run = last && shift(last, 1) === day ? run + 1 : 1;
		last = day;
		best = Math.max(best, run);
	}
	return {
		current: last >= shift(today, -1) ? run : 0,
		best,
		total: dates.length,
		month: dates.filter((d) => d.startsWith(today.slice(0, 7))).length,
	};
}
export function calendar(month: string) {
	const start = month.slice(0, 7) + "-01";
	const offset = (new Date(start).getUTCDay() + 6) % 7;
	return Array.from({ length: 42 }, (_, i) => shift(start, i - offset)).slice(
		0,
		Math.ceil(
			(offset +
				new Date(
					Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0),
				).getUTCDate()) /
				7,
		) * 7,
	);
}
