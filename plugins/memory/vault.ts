import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { masked } from "./masking.ts";
import { scan } from "./notes.ts";
import { full, Store } from "./store.ts";

// Only these fixed files, never a project path or a filename supplied by a caller.
function exists(path: string, dir = false) {
	const stat = lstatSync(path, { throwIfNoEntry: false });
	if (!stat) return false;
	if (dir ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) throw Error("Unsafe memory path");
	return true;
}
function render(s: Store) {
	const lines = ["# Memory v1"];
	const usage = s.db.prepare("SELECT access_count,last_accessed_at FROM accesses WHERE id=?");
	for (const table of ["notes", "versions", "pending", "resolved"] as const) {
		lines.push(`## ${table}`);
		for (const row of s.db
			.prepare(`SELECT ${table === "pending" || table === "resolved" ? "*" : full} FROM ${table} ORDER BY rowid`)
			.all()) {
			const { summary, ...meta } = row;
			if (table === "notes") {
				const stats = usage.get(row.id);
				if (stats) Object.assign(meta, stats);
			}
			lines.push(`- ${JSON.stringify(summary)}`, `    ${JSON.stringify(meta)}`);
		}
	}
	return `${lines.join("\n")}\n`;
}
export function load(text: string) {
	const s = new Store(":memory:");
	try {
		const lines = text.trimEnd().split("\n");
		if (lines[0] !== "# Memory v1") throw Error("Unknown memory format");
		let i = 1;
		const usage = s.db.prepare("INSERT INTO accesses VALUES(?,?,?)");
		for (const table of ["notes", "versions", "pending", "resolved"] as const) {
			if (lines[i++] !== `## ${table}`) throw Error("Incomplete memory file");
			const fields = (
				table === "pending" || table === "resolved" ? "id,revision,summary,details,source,updated" : full
			)
				.split(",")
				.map((x) => x.trim());
			const insert = s.db.prepare(`INSERT INTO ${table}(${fields}) VALUES(${fields.map(() => "?")})`);
			while (lines[i]?.startsWith("- ")) {
				const summary = JSON.parse(scan([lines[i++]!]).items[0]!.text);
				const meta = JSON.parse(lines[i++]!);
				insert.run(...fields.map((k) => (k === "summary" ? summary : meta[k])));
				if (table === "notes" && meta.access_count !== undefined)
					usage.run(meta.id, meta.access_count, meta.last_accessed_at);
			}
		}
		if (render(s) !== text) throw Error("Invalid memory file. Restore the last complete copy.");
		return s;
	} catch (error) {
		s.db.close();
		throw error;
	}
}
function migrate(base: string, dir: string) {
	const stage = mkdtempSync(`${dir}-stage-`);
	try {
		const original = `${base}.sqlite`;
		const copy = join(stage, "import.sqlite");
		if (exists(original)) {
			for (const suffix of ["-wal", "-shm", "-journal"]) exists(original + suffix);
			const old = new DatabaseSync(original, { readOnly: true });
			try {
				old.prepare("VACUUM INTO ?").run(join(stage, "backup.sqlite"));
				old.prepare("VACUUM INTO ?").run(copy);
			} finally {
				old.close();
			}
		}
		const s = new Store(copy);
		try {
			const text = render(s);
			load(text).db.close();
			writeFileSync(join(stage, "Memory.md"), text, { mode: 0o600, flag: "wx", flush: true });
		} finally {
			s.db.close();
		}
		rmSync(copy);
		renameSync(stage, dir);
	} finally {
		rmSync(stage, { force: true, recursive: true });
	}
}
export function withVault<T>(root: string, person: string, fn: (store: Store) => T) {
	const base = join(root, `kavii-memory-${Buffer.from(person).toString("hex")}`);
	const dir = `${base}.private`;
	const lock = `${dir}.lock`;
	mkdirSync(lock, { mode: 0o700 });
	try {
		const marker = `${base}.migrated`;
		if (!exists(dir, true)) {
			if (exists(marker)) throw Error("Missing private directory. Restore from backup.");
			migrate(base, dir);
		}
		if (!exists(marker)) writeFileSync(marker, "1\n", { mode: 0o600, flag: "wx", flush: true });
		const path = join(dir, "Memory.md");
		if (!exists(path)) throw Error("Missing Memory.md. Restore from backup.");
		const text = readFileSync(path, "utf8");
		const s = load(text);
		try {
			const result = fn(s);
			const next = render(s);
			if (next !== text) {
				const temp = join(dir, randomUUID());
				writeFileSync(temp, next, { flag: "wx", mode: 0o600, flush: true });
				renameSync(temp, path);
			}
			return result;
		} finally {
			s.db.close();
		}
	} finally {
		rmSync(lock, { recursive: true });
	}
}

// A person opts in by copying selected text into exactly one file here. No crawl or link following.
export function documents(root: string, person: string, query: string) {
	const dir = join(root, `kavii-memory-${Buffer.from(person).toString("hex")}.private`);
	const file = join(dir, "Documents.md");
	const terms = query.match(/[\p{L}\p{N}]+/gu)?.slice(0, 16);
	if (!terms || !exists(dir, true) || !exists(file)) return [];
	if (lstatSync(file).size > 2_000_000) throw Error("Documents.md exceeds 2 MB.");
	const db = new DatabaseSync(":memory:");
	try {
		db.exec("CREATE VIRTUAL TABLE passages USING fts5(text)");
		const insert = db.prepare("INSERT INTO passages(rowid,text) VALUES(?,?)");
		for (const [i, line] of readFileSync(file, "utf8").split("\n").entries())
			if (line.trim()) insert.run(i + 1, masked(line));
		return db
			.prepare(
				`SELECT rowid,snippet(passages,0,'','','…',50) AS passage FROM passages WHERE passages MATCH ? ORDER BY rank LIMIT 8`,
			)
			.all(terms.map((t) => `"${t}"*`).join(" OR "))
			.map((r) => ({ file: "Documents.md", line: Number(r.rowid), text: String(r.passage).slice(0, 800) }));
	} finally {
		db.close();
	}
}
