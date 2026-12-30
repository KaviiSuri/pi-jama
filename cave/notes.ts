import { links, resolver, type Edge } from "./links.ts";
import { constants as flags } from "node:fs";
import { open, realpath, readdir } from "node:fs/promises";
import { join } from "node:path";
type Address = { section: string; day: string };
const valid = (day: string) =>
	/^\d{4}-\d\d-\d\d$/.test(day) &&
	Number.isFinite(Date.parse(day)) &&
	new Date(day).toISOString().startsWith(day);
export function notes(root: string) {
	const saving = new Set<string>();
	async function locate({ section, day }: Address) {
		if (!valid(day) || !["Morning Pages", "Scratch"].includes(section))
			throw Error("Invalid page");
		const folder = join(root, section);
		if ((await realpath(folder)) !== folder)
			throw Error("Unexpected vault location");
		return {
			folder,
			path: join(
				folder,
				section === "Scratch" ? `Scratch ${day}.md` : `${day}.md`,
			),
		};
	}
	async function content(path: string) {
		const file = await open(
			path,
			flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK,
		).catch((e) => {
			if (e.code !== "ENOENT") throw e;
			return null;
		});
		if (!file) return "";
		try {
			const stat = await file.stat();
			if (!stat.isFile() || stat.nlink !== 1) throw Error("Not a regular page");
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				await file.readFile(),
			);
		} finally {
			await file.close();
		}
	}
	return {
		async wiki({ path }: { path: string }) {
			const folder = join(root, "wiki");
			if ((await realpath(folder)) !== folder)
				throw Error("Unexpected wiki location");
			const paths: string[] = [];
			async function visit(dir: string) {
				for (const e of await readdir(join(folder, dir), {
					withFileTypes: true,
				})) {
					if (e.name.startsWith(".")) continue;
					const rel = join(dir, e.name);
					if (e.isDirectory()) await visit(rel);
					else if (e.isFile() && rel.endsWith(".md"))
						paths.push(rel.slice(0, -3));
				}
			}
			await visit("");
			paths.sort();
			if (path && !paths.includes(path)) throw Error("Not a wiki page");
			const sources: string[] = [];
			for (const area of ["Morning Pages", "Scratch"]) {
				const dir = join(root, area);
				const files = await readdir(dir, { withFileTypes: true }).catch((e) => {
					if (e.code === "ENOENT") return [];
					throw e;
				});
				if ((await realpath(dir).catch(() => null)) !== dir) continue;
				for (const f of files) {
					if (!f.isFile() || !f.name.endsWith(".md")) continue;
					const name = f.name.slice(0, -3);
					if (valid(name.replace(/^Scratch /, "")))
						sources.push(area + "/" + name);
				}
			}
			const resolve = resolver([...paths, ...sources]);
			const edges: Edge[] = [];
			let text = "";
			for (const from of paths) {
				const file = join(folder, from + ".md");
				if ((await realpath(file)) !== file) throw Error("Unexpected page");
				const raw = await content(file);
				if (from === path) text = raw;
				edges.push(...links(from, raw, resolve));
			}
			return { paths, text, edges };
		},
		async read(a: Address) {
			const { folder, path } = await locate(a);
			const prefix = a.section === "Scratch" ? "Scratch " : "";
			const days = (await readdir(folder))
				.filter((n) => n.startsWith(prefix) && n.endsWith(".md"))
				.map((n) => n.slice(prefix.length, -3))
				.filter(valid)
				.sort()
				.reverse();
			const written: string[] = [];
			for (const d of days) {
				const target = join(folder, prefix + d + ".md");
				try {
					if ((await content(target)).trim()) written.push(d);
				} catch {
					/* Skip unreadable entries in the calendar. */
				}
			}
			return { text: await content(path), days: written };
		},
		async append(a: Address & { base: string; entry: string }) {
			if (!a.entry.trim()) throw Error("Write something first");
			const { path } = await locate(a);
			if (saving.has(path)) throw Error("Save in progress");
			saving.add(path);
			try {
				const before = await content(path);
				if (before !== a.base)
					throw Error("Page changed. Refresh before saving.");
				const extra =
					(before
						? before.endsWith("\n\n")
							? ""
							: before.endsWith("\n")
								? "\n"
								: "\n\n"
						: "") +
					a.entry +
					(a.entry.endsWith("\n") ? "" : "\n");
				const file = await open(
					path,
					flags.O_WRONLY |
						flags.O_APPEND |
						flags.O_NOFOLLOW |
						flags.O_NONBLOCK |
						(before ? 0 : flags.O_CREAT),
					0o600,
				);
				try {
					const stat = await file.stat();
					if (
						!stat.isFile() ||
						stat.nlink !== 1 ||
						stat.size !== Buffer.byteLength(before)
					)
						throw Error("Refresh the page first");
					await file.writeFile(extra);
					await file.sync();
				} finally {
					await file.close();
				}
				return before + extra;
			} finally {
				saving.delete(path);
			}
		},
	};
}
