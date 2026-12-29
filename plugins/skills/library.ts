import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";

const metadata = ".pi-roam-skill.json";
const entry = "SKILL.md";
type File = { path: string; text: string };
type Origin = { source: string; revision: string; upstream: string };
type Change = {
	action: string;
	scope: string;
	id: string;
	stamp: string;
	files: readonly File[];
	source: string;
	revision: string;
	target: string;
};
type Row = {
	scope: string;
	id: string;
	name: string;
	description: string;
	disabled: boolean;
	path: string;
	source: string;
	revision: string;
};

function root(home: string, project: string, scope: string) {
	const base = scope === "repo" || scope === "project" ? project : home;
	if (!isAbsolute(base)) throw new Error("No folder available for this scope");
	switch (scope) {
		case "repo":
		case "home":
			return resolve(base, ".agents");
		case "project":
			return resolve(base, ".pi");
		case "pi":
			return resolve(base, ".config/pi");
		default:
			throw new Error("Unknown scope");
	}
}
function folder(base: string, disabled: boolean) {
	return join(base, disabled ? "skills-disabled" : "skills");
}
function checkId(id: string) {
	if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(id)) throw new Error("Invalid skill id");
}
function checkPath(path: string) {
	if (
		!path.isWellFormed() ||
		path
			.split("/")
			.some(
				(part) =>
					!part ||
					part === "." ||
					part === ".." ||
					/[\\:\p{Cc}]/u.test(part) ||
					[".git", metadata].includes(part.toLowerCase()),
			)
	)
		throw new Error(`Unsafe file path: ${path}`);
}
async function info(path: string) {
	try {
		const stat = await lstat(path);
		if (stat.isSymbolicLink()) throw new Error(`Refusing symlink: ${path}`);
		return stat;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}
// Check every component, including missing roots before creating them.
async function directory(path: string, create = false): Promise<boolean> {
	// macOS system aliases, including the prefix of os.tmpdir().
	if (process.platform === "darwin" && (path === "/var" || path === "/tmp")) return true;
	const parent = dirname(path);
	if (parent !== path && !(await directory(parent, create))) return false;
	const stat = await info(path);
	if (stat && !stat.isDirectory()) throw new Error(`Not a folder: ${path}`);
	if (!stat && create) await mkdir(path, { mode: 0o700 });
	return !!stat || create;
}
async function text(path: string) {
	const stat = await info(path);
	if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 8 * 1024 * 1024)
		throw new Error(`Not an editable file: ${path}`);
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		const content = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(await file.readFile());
		if (content.includes("\0")) throw new Error(`Binary file: ${path}`);
		return content;
	} finally {
		await file.close();
	}
}
const local: Origin = { source: "", revision: "", upstream: "" };
async function legacy(home: string): Promise<Map<string, Origin>> {
	const result = new Map<string, Origin>();
	try {
		const base = root(home, "", "home");
		if (!(await directory(base))) return result;
		const lock = JSON.parse(await text(join(base, ".skill-lock.json")));
		for (const [id, value] of Object.entries(lock.skills)) {
			if (!value || typeof value !== "object" || !("source" in value) || typeof value.source !== "string") continue;
			const revision =
				"skillFolderHash" in value && typeof value.skillFolderHash === "string" ? value.skillFolderHash : "";
			result.set(id, { source: value.source, revision, upstream: "" });
		}
	} catch {
		/* The external installer lock is optional and never written here. */
	}
	return result;
}
async function origin(path: string, fallback = local): Promise<Origin> {
	const file = join(path, metadata);
	if (!(await info(file))) return fallback;
	const { source, revision, upstream } = JSON.parse(await text(file));
	if (typeof source !== "string" || typeof revision !== "string" || typeof upstream !== "string")
		throw new Error("Invalid skill metadata");
	return { source, revision, upstream };
}
function frontmatter(md: string) {
	const header = /^\uFEFF?---\n([\s\S]*?)\n---(?:\n|$)/.exec(md.replaceAll("\r\n", "\n"))?.[1] ?? "";
	return header;
}
function field(header: string, key: string) {
	const raw = new RegExp(`^${key}:[ \\t]*(.*(?:\\n[ \\t]+.*)*)`, "m").exec(header)?.[1] ?? "";
	return raw
		.trim()
		.replace(/^[>|][-+]?\s*/, "")
		.replace(/\s*\n\s*/g, " ")
		.replace(/^(['"])(.*)\1$/, "$2");
}
export async function list(home: string, project: string): Promise<Row[]> {
	const rows: Row[] = [];
	const lock = await legacy(home);
	for (const scope of project ? ["project", "repo", "pi", "home"] : ["pi", "home"]) {
		const base = root(home, project, scope);
		for (const disabled of [false, true]) {
			const dir = folder(base, disabled);
			if (!(await directory(dir))) continue;
			for (const item of await readdir(dir, { withFileTypes: true })) {
				const id = item.name;
				if (!item.isDirectory() || id.startsWith(".")) continue;
				try {
					checkId(id);
					const path = join(dir, id);
					const md = await text(join(path, entry));
					const header = frontmatter(md);
					const { source, revision } = await origin(path, scope === "home" ? lock.get(id) : undefined);
					rows.push({
						scope,
						id,
						path,
						disabled,
						source,
						revision,
						name: field(header, "name") || id,
						description: field(header, "description"),
					});
				} catch {
					/* One unreadable or unrelated directory shouldn't hide the library. */
				}
			}
		}
	}
	return rows.sort((a, b) => a.name.localeCompare(b.name));
}
async function locate(base: string, id: string) {
	checkId(id);
	const found = [];
	for (const disabled of [false, true]) {
		const dir = folder(base, disabled),
			path = join(dir, id);
		if ((await directory(dir)) && (await info(path))) found.push({ path, disabled });
	}
	if (found.length > 1) throw new Error("Skill exists in both enabled and disabled folders");
	return found.at(0);
}
function hash(value: unknown) {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function digest(files: readonly File[]) {
	return hash(files.map(({ path, text }) => [path, text]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
async function snapshot(home: string, project: string, scope: string, id: string) {
	const location = await locate(root(home, project, scope), id);
	if (!location) throw new Error("Skill not found");
	const files: File[] = [],
		modes = new Map<string, number>();
	async function visit(dir: string, prefix: string) {
		for (const name of (await readdir(dir)).sort()) {
			const path = prefix + name,
				full = join(dir, name);
			if (path === metadata) continue;
			checkPath(path);
			const stat = await info(full);
			if (stat?.isDirectory()) await visit(full, `${path}/`);
			else {
				files.push({ path, text: await text(full) });
				modes.set(path, stat?.mode ?? 0);
			}
		}
	}
	await visit(location.path, "");
	if (!files.some((file) => file.path === entry)) throw new Error("Missing SKILL.md");
	const provenance = await origin(location.path, scope === "home" ? (await legacy(home)).get(id) : undefined);
	const content = digest(files);
	// A legacy lock's Git tree hash isn't a verified baseline for local files.
	const modified = !!provenance.source && content !== provenance.upstream;
	const stamp = hash([location.path, content, provenance, [...modes]]);
	return { ...location, files, modes, stamp, modified, provenance };
}
export async function readSkill(home: string, project: string, scope: string, id: string) {
	const { files, stamp, modified } = await snapshot(home, project, scope, id);
	return { files, stamp, modified };
}
async function writeStage(dir: string, files: readonly File[], provenance: Origin, modes?: Map<string, number>) {
	const manifest = files.find((file) => file.path === entry);
	if (!manifest) throw new Error("Missing SKILL.md");
	if (!field(frontmatter(manifest.text), "description").trim()) throw new Error("SKILL.md requires a description");
	for (const file of files) {
		checkPath(file.path);
		if (!file.text.isWellFormed() || file.text.includes("\0") || Buffer.byteLength(file.text) > 8 * 1024 * 1024)
			throw new Error(`Not an editable file: ${file.path}`);
		const path = join(dir, file.path);
		await mkdir(dirname(path), { recursive: true, mode: 0o700 });
		await writeFile(path, file.text, { flag: "wx", mode: (modes?.get(file.path) ?? 0) & 0o111 ? 0o700 : 0o600 });
	}
	await writeFile(join(dir, metadata), JSON.stringify(provenance), { flag: "wx", mode: 0o600 });
}
async function change(home: string, project: string, args: Change) {
	const { action, scope, id, stamp, target } = args;
	const base = root(home, project, scope);
	async function current() {
		const skill = await snapshot(home, project, scope, id);
		if (skill.stamp !== stamp) throw new Error("Stale skill. Reload before editing.");
		return skill;
	}
	const old = action === "create" ? undefined : await current();
	const transfer = action === "copy" || action === "move";
	const destination = transfer ? root(home, project, target) : base;
	const replacing = action === "save" || action === "update";
	if (old) {
		switch (action) {
			case "enable":
			case "disable": {
				const disabled = action === "disable";
				if (old.disabled === disabled) return;
				const dir = folder(base, disabled);
				await directory(dir, true);
				await current();
				await rename(old.path, join(dir, id));
				return;
			}
			case "remove":
				await retire(root(home, "", "home"), id, old.path);
				return;
			case "update":
				if (old.modified)
					throw new Error("Local changes or unverified source. Update would overwrite local files.");
				if (!old.provenance.source || args.source !== old.provenance.source)
					throw new Error("Update source does not match");
				break;
			case "copy":
			case "move":
			case "save":
				break;
			default:
				throw new Error("Unknown skill action");
		}
	}
	async function vacant() {
		if (await locate(destination, id)) throw new Error("Skill already exists");
	}
	if (!replacing) await vacant();
	const files = transfer && old ? old.files : args.files;
	const provenance =
		old && action !== "update"
			? old.provenance
			: { source: args.source, revision: args.revision, upstream: digest(files) };
	const dir = folder(destination, old?.disabled ?? false);
	await directory(dir, true);
	const stage = await mkdtemp(join(destination, ".skill-stage-"));
	try {
		await writeStage(stage, files, provenance, old?.modes);
		if (old) await current();
		if (!replacing) await vacant();
		const backup = replacing && old ? await retire(root(home, "", "home"), id, old.path) : undefined;
		const path = join(dir, id);
		try {
			await rename(stage, path);
		} catch (error) {
			if (backup && !(await info(path))) await rename(backup, path);
			throw error;
		}
		if (action === "move" && old) {
			await current();
			await retire(root(home, "", "home"), id, old.path);
		}
	} finally {
		await rm(stage, { recursive: true, force: true });
	}
}
// Keep prior trees outside prompt discovery, including any files added during a save.
async function retire(base: string, id: string, path: string) {
	const dir = join(base, ".skill-backups");
	await directory(dir, true);
	const backup = join(await mkdtemp(join(dir, `${Date.now()}-`)), id);
	await rename(path, backup);
	return backup;
}
// Serialize competing requests so a stamp can only win one conflicting write.
let pending = Promise.resolve();
export async function mutate(home: string, project: string, args: Change): Promise<void> {
	const next = pending.then(() => change(home, project, args));
	pending = next.catch(() => {});
	return next;
}
