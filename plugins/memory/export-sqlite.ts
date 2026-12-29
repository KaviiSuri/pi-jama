// Offline rollback. Never replace a database, and never let a pending claim become current by accident.
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "./vault.ts";
export function exportSnapshot(input: string, destination: string) {
	if (existsSync(destination)) throw Error("Use a new destination");
	const dir = mkdtempSync(join(dirname(destination), ".export-"));
	try {
		const s = load(readFileSync(input, "utf8"));
		try {
			if (s.db.prepare("SELECT 1 FROM pending LIMIT 1").get()) throw Error("Settle all pending questions first");
			const temp = join(dir, "notes.sqlite");
			s.db.prepare("VACUUM INTO ?").run(temp);
			renameSync(temp, destination);
		} finally {
			s.db.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [input, out] = process.argv.slice(2);
	if (!input || !out) throw Error("Usage: node export-sqlite.ts Memory.md fresh.sqlite");
	exportSnapshot(input, out);
}
