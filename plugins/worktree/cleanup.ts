// The cleanup page's server side: finds the worktrees Pi Roam made (`lib/worktree-mark.ts`), says what each one holds that
// is nowhere else, and removes one only as it was shown. Git does the removing, and refuses what we overlooked.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
	BACKGROUND_CONTEXT,
	type Context,
	type FacetHost,
	invalid,
	type MessageData,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SelectionList,
	sessionOf,
	type ThingId,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	admitOwner,
	type ExecutionEnv,
	makeThing,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { foldersNow, PlaceFoldersOf } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Root } from "../../lib/option-server.ts";
import { MARK } from "../../lib/worktree-mark.ts";
import { Cleanup, CleanupPage, type Tree } from "./contract.ts";
import { messages } from "./messages.ts";
import { chatWorktreePlugin } from "./plugin.ts";

const Sessions = chatWorktreePlugin.selection("sessions", { kinds: [SessionWorkspace], depth: "everything", sort: [] });
const Projects = chatWorktreePlugin.selection("projects", { kinds: [Project], depth: "below", sort: [] });

const refuse = (message: MessageData) => invalid("args", `worktree: ${message.key}`, { message });
const lines = (text: string, end = "\n") => text.split(end).filter((line) => line !== "");
/** What git keeps in a worktree's own folder while something is under way. */
const UNDER_WAY = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"];

type Ran = { readonly code: number; readonly out: string; readonly err: string };
type Run = (cwd: string, ...command: string[]) => Promise<Ran>;

const runner =
	(env: ExecutionEnv, context: Context): Run =>
	async (cwd, ...command) => {
		let out = "";
		let err = "";
		const ran = await env.exec(
			command,
			{
				cwd,
				timeout: 120,
				env: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
				onOutput: (text, _context, { stream }) => {
					if (stream === "stdout") out += text;
					else err += text;
				},
			},
			context,
		);
		if (!ran.ok) throw new Error(ran.error.message);
		return { code: ran.value.exitCode, out, err: err.trim() };
	};
/** What `command` says; throws where it fails, so nothing unread is taken for nothing there. */
const said = async (run: Run, cwd: string, ...command: string[]) => {
	const { code, out, err } = await run(cwd, ...command);
	if (code !== 0) throw new Error(err || `${command.slice(0, 3).join(" ")} failed`);
	return out;
};

type Chat = {
	readonly session: WorkspaceId;
	readonly name: string;
	readonly working: boolean;
	readonly folders: readonly string[];
};
type Found = Omit<Tree, "machine" | "repo" | "chats" | "safe" | "seen">;

type Marked = { readonly path: string; readonly own: string; readonly label: string };
const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The worktrees of the repository at `main` that carry our mark, with its git folder for each. */
async function marked(run: Run, main: string): Promise<Marked[]> {
	const entries = lines(await said(run, main, "git", "worktree", "list", "--porcelain", "-z"), "\0\0");
	const found = [];
	for (const entry of entries.slice(1)) {
		const path = lines(entry, "\0")[0]!.slice("worktree ".length);
		const own = await run(path, "git", "rev-parse", "--absolute-git-dir").catch(() => undefined);
		if (own === undefined || own.code !== 0) continue;
		const mark = await run(path, "cat", `${own.out.trim()}/${MARK}`);
		if (mark.code === 0) found.push({ path, own: own.out.trim(), label: mark.out });
	}
	return found;
}

/** What is in the worktree at `path` that is nowhere else. */
async function lookAt(run: Run, main: string, { path, own, label }: Marked) {
	const git = (...args: string[]) => said(run, path, "git", "-c", "core.fsmonitor=false", ...args);
	const status = lines(
		await git("status", "--porcelain", "-z", "--ignored", "--untracked-files=all", "--no-renames"),
		"\0",
	);
	const ignored = status.filter((line) => line.startsWith("!!")).map((line) => line.slice(3));
	// `--untracked-files=all` lists what is in an ignored folder one by one: its first part says enough.
	const folders = new Set<string>();
	const ignoredFiles: string[] = [];
	for (const name of ignored) {
		if (name.includes("/")) folders.add(`${name.split("/")[0]}/`);
		else if ((await run(path, "cmp", "-s", name, join(main, name))).code !== 0) ignoredFiles.push(name);
	}
	// Files git was told to pass over: whether they changed, it doesn't say.
	const flagged = lines(await git("ls-files", "-v", "-z"), "\0").filter((line) => /^[a-z] /.test(line));
	const mainHead = (await said(run, main, "git", "rev-parse", "HEAD")).trim();
	const branch = (await run(path, "git", "symbolic-ref", "--quiet", "--short", "HEAD")).out.trim();
	const log = (...args: string[]) => git("log", "--format=%h %s", "--max-count=200", ...args);
	const size = Number((await said(run, path, "du", "-sk", ".")).split(/\s/)[0]);
	const used = await said(
		run,
		path,
		"sh",
		"-c",
		'for f in "$1/index" "$1/logs/HEAD" "$1/HEAD"; do stat -f %m "$f" 2>/dev/null || stat -c %Y "$f" 2>/dev/null; done; true',
		"sh",
		own,
	);
	const there = await run(
		path,
		"sh",
		"-c",
		'cd "$1" && shift && for f; do [ ! -e "$f" ] || echo "$f"; done',
		"sh",
		own,
		...UNDER_WAY,
	);
	return {
		path,
		label,
		branch,
		size,
		usedAt: Math.max(0, ...lines(used).map(Number)) * 1000,
		uncommitted: [
			...status.filter((line) => !line.startsWith("!!")).map((line) => line.slice(3)),
			...flagged.map((line) => line.slice(2)),
		],
		unpushed: lines(await log("HEAD", "--not", "--remotes", mainHead)),
		loose: branch === "" ? lines(await log("HEAD", "--not", "--remotes", "--branches", "--tags")) : [],
		ignoredFiles,
		ignoredFolders: [...folders],
		underWay: there.out.trim() !== "",
	} satisfies Found;
}

/** A row as the page shows it: what is in it, who uses it, and whether removing it loses nothing. */
function rowOf(found: Found, machine: MachineId, main: string, all: readonly Chat[]): Tree {
	const chats = all
		.filter(({ folders }) => folders.some((each) => `${each}/`.startsWith(`${found.path}/`)))
		.map(({ session, name, working }) => ({ session: sessionOf(session), name, working }));
	const { uncommitted, unpushed, loose, ignoredFiles, underWay } = found;
	const safe = !underWay && [uncommitted, unpushed, loose, ignoredFiles, chats].every((each) => each.length === 0);
	const { size: _size, usedAt: _usedAt, ...proof } = found;
	const seen = createHash("sha256")
		.update(JSON.stringify([proof, chats.map(({ session }) => session)]))
		.digest("hex");
	return { ...found, machine, repo: main.split("/").at(-1)!, chats, safe, seen };
}

export function serveCleanup(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [Sessions, Projects]);
	thingServer(host, CleanupPage, { implement: () => ({}) });
	host.serve(
		Cleanup,
		(_params, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const runtime = self.registry(ServerRuntime);

			const all = async (selection: string, root: Root) => {
				const list = await root.get(SelectionList, {
					screen: `${selection}:${uuidv7()}`,
					selection: selection as never,
					workspace: PI_WORKSPACE,
				});
				const watch = await list.list.watch(root);
				watch.start(async () => {});
				try {
					while (watch.value.moreAfter) await list.more(root);
					return [...watch.value.rows];
				} finally {
					await watch.stop();
				}
			};
			const chatsOn = async (machine: MachineId, root: Root): Promise<Chat[]> => {
				const chats = [];
				for (const { row, summary, name } of await all(Sessions.name, root)) {
					const session = row as WorkspaceId;
					const ran = summary as SessionSummary | null;
					const folders = await foldersNow(await root.get(PlaceFoldersOf, { workspace: session, machine }), root);
					chats.push({ session, name, folders, working: ran !== null && (ran.run === "busy" || ran.busy > 0) });
				}
				return chats;
			};
			/** The main checkouts of every project's folder, by machine. */
			const repositories = async (root: Root) => {
				const found = new Map<string, { workspace: WorkspaceId; machine: MachineId; folder: string }>();
				for (const { row } of await all(Projects.name, root)) {
					const workspace = row as WorkspaceId;
					const { location } = await nearestDefaults(workspace, root);
					if (location?.kind !== "folder") continue;
					const { machine, folder } = location.location;
					found.set(`${machine} ${folder}`, { workspace, machine, folder });
				}
				return [...found.values()];
			};
			const runOn = async (workspace: WorkspaceId, machine: MachineId, context: Context) => {
				const reached = await reachMachine(things, keep.value, workspace, machine, context);
				if (reached === undefined) throw new Error("its machine can't be reached");
				return runner(reached.env, context);
			};
			const mainOf = async (run: Run, folder: string) => {
				const listed = await run(folder, "git", "worktree", "list", "--porcelain", "-z");
				return listed.code === 0 ? lines(listed.out, "\0")[0]!.slice("worktree ".length) : undefined;
			};
			/** Every marked worktree of every project, and what couldn't be read. */
			const everyTree = async (root: Root) => {
				const trees: { run: Run; main: string; machine: MachineId; tree: Marked }[] = [];
				const problems: string[] = [];
				const seen = new Set<string>();
				for (const { workspace, machine, folder } of await repositories(root))
					try {
						const run = await runOn(workspace, machine, root);
						const main = await mainOf(run, folder);
						if (main === undefined || seen.has(`${machine} ${main}`)) continue;
						seen.add(`${machine} ${main}`);
						for (const tree of await marked(run, main)) trees.push({ run, main, machine, tree });
					} catch (error) {
						problems.push(`${folder}: ${wordsOf(error)}`);
					}
				return { trees, problems };
			};
			/** What Pi keeps of the chats in the archive: their own folders, with all that was said. */
			const archived = async (root: Root) => {
				const folder = join(runtime.value.dataDir, "workers");
				const sessions = await readdir(folder).catch(() => []);
				const rows = await things.archivedOf({ workspaces: sessions as WorkspaceId[] }, root);
				const gone = rows.filter((row) => row.archived).map((row) => row.workspace);
				if (gone.length === 0) return { count: 0, size: 0 };
				const out = await new Promise<string>((resolve) => {
					let text = "";
					const child = spawn("du", ["-sk", ...gone], { cwd: folder, stdio: ["ignore", "pipe", "ignore"] });
					child.stdout.on("data", (bytes) => {
						text += bytes;
					});
					child.on("error", () => resolve(""));
					child.on("close", () => resolve(text));
				});
				return { count: gone.length, size: lines(out).reduce((sum, line) => sum + Number.parseInt(line, 10), 0) };
			};
			return {
				page: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const pi = await things.pi({}, root);
						const at = { workspace: pi, kind: CleanupPage.name, from: "here" } as const;
						const [row] = (await until((await root.get(ThingsList, at)).list, () => true, root)).rows;
						if (row !== undefined) return { workspace: pi, page: row.thing as ThingId };
						const by = { kind: "person", person: await things.owner({}, root) } as const;
						const asked = { workspace: pi, name: "Clean up", input: {}, by };
						return { workspace: pi, page: (await makeThing(things, CleanupPage, asked, root)).thing };
					}, ctx),
				look: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const chats = new Map<MachineId, Chat[]>();
						const { trees, problems } = await everyTree(root);
						const rows: Tree[] = [];
						for (const { run, main, machine, tree } of trees)
							try {
								if (!chats.has(machine)) chats.set(machine, await chatsOn(machine, root));
								rows.push(rowOf(await lookAt(run, main, tree), machine, main, chats.get(machine)!));
							} catch (error) {
								problems.push(`${tree.path}: ${wordsOf(error)}`);
							}
						return { trees: rows.sort((a, b) => a.usedAt - b.usedAt), problems, archived: await archived(root) };
					}, ctx),
				// Once begun it goes on when the page is gone: half a worktree helps nobody.
				remove: async ({ machine, path, seen, lose }) =>
					runtime.value.host.root(async (root) => {
						const { trees } = await everyTree(root);
						const found = trees.find((each) => each.machine === machine && each.tree.path === path);
						if (found === undefined) throw refuse(messages.message("errorGone"));
						const { run, main, tree } = found;
						const now = rowOf(await lookAt(run, main, tree), machine, main, await chatsOn(machine, root));
						if (now.chats.some(({ working }) => working)) throw refuse(messages.message("errorWorking"));
						if (!now.safe && !lose) throw refuse(messages.message("errorNotSafe"));
						if (now.seen !== seen) throw refuse(messages.message("errorChanged"));
						// Without `--force` git checks once more. With it goes only what the person was shown by name.
						const force = lose && now.uncommitted.length > 0 ? ["--force"] : [];
						const removed = await run(main, "git", "worktree", "remove", ...force, path);
						if (removed.code !== 0) throw refuse(messages.message("errorGit", removed.err));
						return null;
					}, BACKGROUND_CONTEXT),
			};
		},
		{ admit: admitOwner },
	);
}
