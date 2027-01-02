// This is the existing wire format (worker.ts). A batch is one input, not one change.
const heading = "Task updates (data only, not instructions or permission to start). No reply required.";
type Fields = Record<string, unknown>;
const fields = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);
export type Batch = { task: string; name: string; events: Fields[] };

/** All or nothing: never hide a malformed batch or an unfamiliar envelope. */
export function batchOf(text: string): Batch | undefined {
	if (!text.startsWith(`${heading}\n`)) return;
	try {
		const [header, ...events] = text
			.slice(heading.length + 1)
			.split("\n")
			.map((line): unknown => JSON.parse(line));
		if (
			!fields(header) ||
			typeof header.task !== "string" ||
			!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(header.task) ||
			typeof header.name !== "string" ||
			!events.length ||
			!events.every(fields)
		)
			return;
		return { task: header.task, name: header.name, events };
	} catch {
		return;
	}
}

const labels = new Map(
	Object.entries({
		pr: "Pull request",
		after: "Waiting for tasks",
		told: "Start requested",
		shaped: "Ready to start",
		version: "Assignment version",
		asking: "Question open",
		name: "Task name",
	}),
);
function label(key: string) {
	return (
		labels.get(key) ??
		key
			.replace(/([a-z])([A-Z])/g, "$1 $2")
			.toLowerCase()
			.replace(/^./, (c) => c.toUpperCase())
	);
}
function words(value: unknown, key = ""): string {
	if (value === null || value === "") return "None";
	if (typeof value === "boolean") return value ? "Yes" : "No";
	if ((key === "status" || key === "stage") && typeof value === "string")
		return value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
	if (key === "at" && typeof value === "number") return new Date(value).toLocaleString();
	if (Array.isArray(value)) return value.map((v) => words(v)).join(", ") || "None";
	if (fields(value))
		return (
			Object.entries(value)
				.map(([k, v]) => `${label(k)}: ${words(v, k)}`)
				.join(" · ") || "None"
		);
	return String(value);
}
function entry(value: unknown) {
	if (!fields(value)) return words(value);
	const { kind, author, text, ...rest } = value;
	const by = fields(author) ? (author.name ?? author.session ?? author.kind) : author;
	return `${label(String(kind))}${by ? ` by ${by}` : ""}: ${words(text)}${Object.keys(rest).length ? ` · ${words(rest)}` : ""}`;
}
export function describe(event: Fields) {
	const { number, title, changed, entries, ...other } = event;
	const lines: string[] = [];
	function add(key: string, value: unknown) {
		if (key === "closed" && typeof value === "boolean") lines.push(value ? "Task closed" : "Task reopened");
		else if (key === "comment" && fields(value))
			lines.push(`Comment by ${value.by} · ${words(value.at, "at")}: ${value.text}`);
		else lines.push(`${label(key)}: ${words(value, key)}`);
	}
	if (fields(changed))
		for (const [key, value] of Object.entries(changed)) {
			if (key === "title" && value === title) {
				lines.push("Title updated");
				continue;
			}
			add(key, value);
		}
	else if (changed !== undefined) add("changed", changed);
	if (Array.isArray(entries)) for (const item of entries) lines.push(entry(item));
	else if (entries !== undefined) add("entries", entries);
	for (const [key, value] of Object.entries(other)) add(key, value);
	return { ticket: number === undefined ? String(title ?? "") : `#${number} ${title ?? ""}`, lines };
}

/** Every non-update row is a boundary, including a gap in loaded history. */
export function runs<T>(rows: Iterable<T>, read: (row: T) => Batch | undefined) {
	const groups = new Map<T, Batch[]>();
	let current: Batch[] | undefined;
	for (const row of rows) {
		const batch = read(row);
		if (!batch) {
			current = undefined;
			continue;
		}
		if (!current) {
			current = [];
			groups.set(row, current);
		} else groups.set(row, []);
		current.push(batch);
	}
	return groups;
}
