import type { Entry, Hit } from "./contract.ts";
import { parseNote } from "./notes.ts";
import type { ChangeView, NoteView, QuestionView } from "./own.ts";
import { isBot } from "./scope.ts";
import type { Store } from "./store.ts";

const date = (time: number) => new Date(time).toLocaleDateString("sv");
const key = (e: Hit) => `${e.id}_${e.revision}`;
const by = (source: string) => (source === "owner" ? ("you" as const) : ("file" as const));
const sourceOf = (source: string) => (source === "owner" ? "you" : source ? `chat ${source.slice(-8)}` : "import");
// Timeline dates track operations. Still true? tracks the underlying claim, not its last operation.
function provenance(history: Entry[]) {
	let i = 0;
	while (i + 1 < history.length) {
		const row = history[i]!,
			previous = history[i + 1]!;
		if (row.source === "owner" && row.reason === "undo" && i + 2 < history.length) {
			i += 2;
			continue;
		}
		if (
			row.summary !== previous.summary ||
			row.details !== previous.details ||
			(row.source === "owner" && (row.reason === "confirm" || row.reason.startsWith("Settled:")))
		)
			break;
		i++;
	}
	return history[i]!;
}
export class MemoryDesk {
	readonly notes: NoteView[] = [];
	readonly changes: ChangeView[] = [];
	readonly questions: QuestionView[] = [];
	readonly store: Store;
	readonly current = new Map<string, Entry>();
	constructor(s: Store, places: { id: string; name: string }[] = []) {
		this.store = s;
		const ids = s.projectIds();
		const titles = new Map(places.map(({ id, name }) => [id, name]));
		const occupied = new Set(places.filter((p) => !isBot(p.id)).map((p) => p.name));
		// The preview, timeline and conflict badges identify groups by title. Even a
		// matching short ID or a project named like a bot must not join two groups.
		for (const id of ids.filter(isBot)) {
			const label = titles.get(id) ?? `Bot · ${id.slice(-8)}`;
			let unique = label;
			for (let n = 2; occupied.has(unique); n++) unique = `${label} (${n})`;
			occupied.add(unique);
			titles.set(id, unique);
		}
		for (const scope of ["", ...ids]) {
			const title = !scope ? "About me" : (titles.get(scope) ?? `Project · ${scope.slice(-8)}`);
			const file = scope ? `Projects/${scope}.md` : "About me.md";
			const lines: NoteView["lines"] = [];
			for (const hit of s.list(scope, "", 0, -1, false, true)) {
				const history = s.history(hit.id);
				const e = history[0]!;
				this.current.set(key(e), e);
				const other = s.db.prepare("SELECT * FROM pending WHERE id=?").get(e.id);
				for (const [i, v] of history.entries()) {
					const prev = history[i + 1];
					this.changes.push({
						id: key(v),
						at: v.updated,
						undoable: i === 0 && !other,
						action: v.source === "owner" && !v.archived ? v.reason : "",
						note: title,
						by: v.source === "owner" ? "page" : "chat",
						before: prev && !prev.archived ? prev.summary : "",
						after: v.archived ? "" : v.summary,
						lines: 1,
					});
				}
				if (e.archived) continue;
				const origin = provenance(history);
				const head = e.pinned ? "## Always" : "## Notes";
				const text = `${e.summary.replace(/\s+/g, " ")} (${by(origin.source)}, ${date(origin.updated)})`;
				const parsed = parseNote(file, `${head}\n- ${text}`)?.lines[0];
				lines.push({
					head,
					text,
					by: parsed?.by ?? by(origin.source),
					date: parsed?.date ?? date(origin.updated),
					always: e.pinned,
					key: key(e),
					source: sourceOf(origin.source),
				});
				if (other)
					this.questions.push({
						id: key(e),
						note: title,
						title: e.topic || e.summary.slice(0, 60),
						line: text,
						why: "Related claims. Neither is suggested until you decide.",
						use: -1,
						sides: [origin, other].map((r) => ({
							text: String(r.summary) + (r.details ? ` · ${r.details}` : ""),
							by: by(String(r.source)),
							where: sourceOf(String(r.source)),
							date: date(Number(r.updated)),
						})),
					});
			}
			this.notes.push({
				file,
				title,
				kind: scope ? "project" : "about",
				folders: isBot(scope) ? ["Private chats with this bot"] : scope ? [scope] : [],
				used: 0,
				limit: 0,
				problem: "",
				heads: ["## Always", "## Notes"],
				lines,
			});
		}
		this.changes.sort((a, b) => b.at - a.at);
	}
	project(file: string) {
		if (!this.notes.some((n) => n.file === file)) throw Error("Unknown scope");
		return file === "About me.md" ? "" : file.slice(9, -3);
	}
	get(id: string) {
		const e = this.current.get(id);
		if (!e) throw Error("Memory changed. Refresh before editing.");
		return e;
	}
	edit(id: string, action: "pin" | "forget" | "confirm" | "change" | "undo", text?: string, details?: string) {
		const e = this.get(id);
		if (action !== "undo" && e.archived) throw Error("Already forgotten");
		const prev = this.store.history(e.id, 2)[1];
		const next =
			action === "undo"
				? (prev ?? { ...e, archived: true })
				: action === "forget"
					? { ...e, archived: true }
					: action === "pin"
						? { ...e, pinned: !e.pinned }
						: { ...e, summary: text ?? e.summary, details: details ?? e.details };
		return this.store.write(
			{ ...next, revision: e.revision, source: "owner", reason: action },
			action === "pin" || action === "undo" ? action : "edit",
		);
	}
	settle(id: string, pick: string, text: string) {
		const e = this.get(id);
		const p = this.store.db.prepare("SELECT * FROM pending WHERE id=? AND revision=?").get(e.id, e.revision);
		if (!p) throw Error("Already settled");
		const summary =
			pick === "own"
				? text
				: pick === "second"
					? String(p.summary)
					: pick === "both" && p.summary !== e.summary
						? `${e.summary}; ${p.summary}`
						: e.summary;
		const details =
			pick === "first"
				? e.details
				: pick === "second"
					? String(p.details)
					: pick === "both"
						? `${e.details}\n${p.details}`
						: "";
		if (summary.length > 400 || details.length > 16000) throw Error("Too long. Write a shorter answer.");
		return this.store.write({ ...e, summary, details, source: "owner", reason: `Settled: ${pick}` }, "settle");
	}
}
export const changeId = key;
