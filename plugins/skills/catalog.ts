import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, opendir } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import type { File, Hit } from "./contract.ts";

type Preview = { name: string; source: string; revision: string; files: File[] };
const maxFile = 1024 * 1024;
const maxTotal = 5 * maxFile;
const maxEntries = 512;
const repoPattern = /^(?:https:\/\/github\.com\/)?([a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+?)(?:\.git)?\/?$/;
const skillPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function repository(source: string) {
	const repo = repoPattern.exec(source)?.[1];
	if (!repo || /\/\.{1,2}$/.test(repo))
		throw new Error("Expected a GitHub owner/repo, GitHub URL or absolute skill folder");
	return repo;
}

async function download(url: string, signal: AbortSignal, limit: number, accept = "*/*") {
	const response = await fetch(url, { signal, redirect: "error", headers: { accept } });
	if (!response.ok || !response.body) {
		await response.body?.cancel();
		throw new Error(`${new URL(url).hostname} returned HTTP ${response.status}`);
	}
	const chunks: Uint8Array[] = [];
	let length = 0;
	for await (const chunk of response.body) {
		length += chunk.length;
		if (length > limit) throw new Error("Download exceeds size limit");
		chunks.push(chunk);
	}
	return Buffer.concat(chunks, length);
}

export async function search(query: string): Promise<Hit[]> {
	const q = query.trim();
	if (!q) return [];
	const url = new URL("https://skills.sh/api/search");
	url.search = new URLSearchParams({ q, limit: "30" }).toString();
	const data = JSON.parse((await download(url.href, AbortSignal.timeout(12000), maxFile)).toString());
	if (!Array.isArray(data?.skills)) throw new Error("Unexpected skills.sh response");
	const results: Hit[] = [];
	for (const row of data.skills) {
		if (
			typeof row?.name !== "string" ||
			!skillPattern.test(row.name) ||
			typeof row.source !== "string" ||
			!repoPattern.test(row.source) ||
			!Number.isSafeInteger(row.installs) ||
			row.installs < 0
		)
			continue;
		results.push({ name: row.name, source: row.source, installs: row.installs });
		if (results.length === 30) break;
	}
	return results;
}

function checkPath(path: string) {
	const parts = path.split("/");
	if (
		path.length > 1024 ||
		parts.length > 32 ||
		parts.some(
			(part) =>
				!part ||
				part === "." ||
				part === ".." ||
				[".git", ".pi-roam-skill.json"].includes(part.toLowerCase()) ||
				/[\\:\p{Cc}]/u.test(part),
		)
	)
		throw new Error(`Unsafe skill path: ${path}`);
}

function decode(path: string, bytes: Buffer) {
	const text = bytes.toString("utf8");
	if (!isUtf8(bytes) || bytes.some((byte) => byte < 9 || (byte > 13 && byte < 32)))
		throw new Error(`Binary file not supported: ${path}`);
	return text;
}

function declaredName(text: string) {
	const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
	return frontmatter && /^name:[ \t]*["']?([\w.-]+)["']?[ \t]*(?:#.*)?\r?$/m.exec(frontmatter)?.[1];
}

async function local(source: string, name: string): Promise<Preview> {
	const root = resolve(source);
	// Reject symlinks above the skill as well, except macOS system aliases.
	for (let parent = dirname(root); parent !== dirname(parent); parent = dirname(parent)) {
		if (process.platform === "darwin" && (parent === "/var" || parent === "/tmp")) break;
		if (!(await lstat(parent)).isDirectory()) throw new Error(`Refusing linked parent: ${parent}`);
	}
	const files: File[] = [];
	let remaining = maxTotal;
	let count = 0;
	async function walk(dir: string) {
		const folder = join(root, dir);
		if (!(await lstat(folder)).isDirectory()) throw new Error("Expected a directory, not a link");
		if (!dir && !(await lstat(join(root, "SKILL.md")))?.isFile())
			throw new Error("Missing SKILL.md or linked manifest");
		for await (const item of await opendir(folder)) {
			if (++count > maxEntries) throw new Error("Too many skill entries");
			const path = dir ? `${dir}/${item.name}` : item.name;
			checkPath(path);
			if (item.isDirectory()) {
				await walk(path);
				continue;
			}
			if (!item.isFile()) throw new Error(`Links and special files not supported: ${path}`);
			const handle = await open(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
			try {
				const stat = await handle.stat();
				if (!stat.isFile() || stat.nlink !== 1)
					throw new Error(`Expected a regular file without hard links: ${path}`);
				if (stat.size > maxFile || stat.size > remaining) throw new Error(`Skill exceeds size limit: ${path}`);
				const bytes = Buffer.alloc(stat.size);
				let offset = 0;
				while (offset < bytes.length) {
					const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
					if (!bytesRead) throw new Error(`File changed during preview: ${path}`);
					offset += bytesRead;
				}
				remaining -= stat.size;
				files.push({ path, text: decode(path, bytes) });
			} finally {
				await handle.close();
			}
		}
	}
	await walk("");
	files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	const manifest = files.find((file) => file.path === "SKILL.md");
	if (!manifest) throw new Error("Missing SKILL.md");
	const actual = declaredName(manifest.text) || name || basename(root);
	if (!skillPattern.test(actual) || (name && actual !== name))
		throw new Error(`Invalid or mismatched skill name: ${actual}`);
	const revision = createHash("sha256").update(JSON.stringify(files)).digest("hex");
	return { source, name: actual, revision, files };
}

type Entry = { path: string; mode: string; size: number };
async function remote(source: string, name: string, signal: AbortSignal): Promise<Preview> {
	const api = `https://api.github.com/repos/${source}`;
	const revision = (await download(`${api}/commits/HEAD`, signal, 128, "application/vnd.github.sha"))
		.toString()
		.trim();
	if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("Invalid GitHub revision");
	const data = JSON.parse(
		(await download(`${api}/git/trees/${revision}?recursive=1`, signal, 10 * maxFile)).toString(),
	);
	if (data?.truncated || !Array.isArray(data?.tree)) throw new Error("Incomplete GitHub tree");
	const tree: Entry[] = data.tree;
	function validate(entry: Entry) {
		checkPath(entry.path);
		if (!["100644", "100755"].includes(entry.mode))
			throw new Error(`Links and submodules not supported: ${entry.path}`);
		if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > maxFile)
			throw new Error(`File exceeds size limit: ${entry.path}`);
	}
	async function read(entry: Entry) {
		validate(entry);
		const path = entry.path.split("/").map(encodeURIComponent).join("/");
		const bytes = await download(
			`https://raw.githubusercontent.com/${source}/${revision}/${path}`,
			signal,
			entry.size,
		);
		if (bytes.length !== entry.size) throw new Error(`Incomplete GitHub file: ${entry.path}`);
		return decode(entry.path, bytes);
	}
	// A published name can differ from its directory, e.g. vercel-react-best-practices.
	const candidates = tree.filter((e) => basename(e.path) === "SKILL.md");
	const rank = (e: Entry) =>
		e.path === `skills/${name}/SKILL.md`
			? 0
			: e.path === `${name}/SKILL.md` || e.path.endsWith(`/${name}/SKILL.md`)
				? 1
				: e.path.startsWith("skills/")
					? 2
					: 3;
	candidates.sort((a, b) => rank(a) - rank(b));
	let scanned = 0;
	for (const manifest of candidates.slice(0, 40)) {
		scanned += manifest.size;
		if (scanned > maxTotal) throw new Error("Manifest scan exceeds size limit");
		const text = await read(manifest);
		const prefix = manifest.path.slice(0, -"SKILL.md".length);
		const actual = declaredName(text) || basename(prefix);
		if (actual !== name) continue;
		const entries = tree.filter((e) => e.path.startsWith(prefix) && e.mode !== "040000");
		if (entries.length > maxEntries) throw new Error("Too many skill files");
		let size = 0;
		for (const entry of entries) {
			validate(entry);
			size += entry.size;
			if (size > maxTotal) throw new Error("Skill exceeds size limit");
		}
		const files: File[] = [];
		for (let i = 0; i < entries.length; i += 6) {
			files.push(
				...(await Promise.all(
					entries.slice(i, i + 6).map(async (entry) => ({
						path: entry.path.slice(prefix.length),
						text: entry === manifest ? text : await read(entry),
					})),
				)),
			);
		}
		return { source, name, revision, files };
	}
	throw new Error(`Could not locate ${name} in ${source}`);
}

// Stage a complete snapshot in memory. No checkout, CLI install, or package hooks.
export async function preview(source: string, name: string): Promise<Preview> {
	const page = /^https:\/\/(?:www\.)?skills\.sh\/([\w-]+\/[\w.-]+)\/([\w.-]+)\/?(?:[?#].*)?$/.exec(source);
	if (page) {
		source = page[1];
		name = page[2];
	}
	if (name && !skillPattern.test(name)) throw new Error("Invalid skill name");
	if (isAbsolute(source)) return local(source, name);
	if (!name) throw new Error("Missing skill name");
	return remote(repository(source), name, AbortSignal.timeout(45000));
}
