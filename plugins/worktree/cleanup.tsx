// The cleanup page: every worktree Pi Roam made, oldest first, with what is in it that is nowhere else. What is safe goes
// with one press and one question; anything else has a question of its own that names what would be lost.
import { Button, Heading } from "@earendil-works/elanor-react";
import { ConfirmSheet, ErrorLine, useAction, useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import styles from "./cleanup.module.css";
import { Cleanup, type Tree } from "./contract.ts";
import { messages } from "./messages.ts";

const useT = () => useMessages(messages).t;
type T = ReturnType<typeof useT>;
type Looked = {
	readonly trees: readonly Tree[];
	readonly problems: readonly string[];
	readonly archived: { count: number; size: number };
};

export function CleanupScreen() {
	const t = useT();
	const hold = useHeld(Cleanup, {}, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const looking = useAction(held);
	const [looked, setLooked] = useState<Looked>();
	const [asked, setAsked] = useState<Tree | "safe">();
	const plain = held?.plain;
	const run = useRef(looking.run);
	run.current = looking.run;
	const look = useCallback(async () => {
		if (plain === undefined) return;
		const result = await run.current((ctx) => plain.look({}, ctx));
		if (result.kind === "done") setLooked(result.value);
	}, [plain]);
	useEffect(() => void look(), [look]);
	const trees = looked?.trees ?? [];
	const safe = trees.filter((tree) => tree.safe);
	const size = safe.reduce((sum, tree) => sum + tree.size, 0);
	return (
		<div className={styles.page} data-cleanup="">
			<header className={styles.head}>
				<Heading className={styles.title} level={1} size={3}>
					{t("cleanup")}
				</Heading>
				<Button disabled={looking.pending} hierarchy="tertiary" onClick={() => void look()}>
					{t("again")}
				</Button>
				{safe.length === 0 ? null : (
					<Button data-clean-safe="" hierarchy="primary" onClick={() => setAsked("safe")}>
						{t("allSafe", safe.length, size)}
					</Button>
				)}
			</header>
			<p className={styles.quiet}>{t("intro")}</p>
			<ErrorLine text={looking.error} />
			{looked === undefined ? (
				<p>{t("looking")}</p>
			) : trees.length === 0 ? (
				<p>{t("none")}</p>
			) : (
				<ul className={styles.trees}>
					{trees.map((tree) => (
						<Row key={`${tree.machine} ${tree.path}`} onClean={() => setAsked(tree)} t={t} tree={tree} />
					))}
				</ul>
			)}
			{looked?.problems.map((problem) => (
				<ErrorLine key={problem} text={problem} />
			))}
			{looked === undefined || looked.archived.count === 0 ? null : (
				<p className={styles.quiet} data-archived="">
					{t("archived", looked.archived.count, looked.archived.size)}
				</p>
			)}
			{asked === undefined || plain === undefined ? null : (
				<Ask
					onClose={() => setAsked(undefined)}
					onConfirm={async (ctx) => {
						// One at a time: the first that is refused stops the rest, and says why.
						try {
							for (const { machine, path, seen, safe: free } of asked === "safe" ? safe : [asked])
								await plain.remove({ machine, path, seen, lose: !free }, ctx);
						} finally {
							void look();
						}
					}}
					t={t}
					trees={asked === "safe" ? safe : [asked]}
				/>
			)}
		</div>
	);
}

/** The chats in a worktree, by name; an untitled one's is its whole first message. */
const namesOf = (tree: Tree) =>
	tree.chats.map(({ name }) => `“${name.length > 40 ? `${name.slice(0, 39).trimEnd()}…` : name}”`).join(", ");

function Row({ tree, onClean, t }: { tree: Tree; onClean: () => void; t: T }) {
	const [now] = useState(() => Date.now());
	const working = tree.chats.some((chat) => chat.working);
	const holds = [
		...(tree.uncommitted.length > 0 ? [t("uncommitted", tree.uncommitted.length)] : []),
		...(tree.unpushed.length > 0 ? [t("unpushed", tree.unpushed.length)] : []),
		...(tree.loose.length > 0 ? [t("loose", tree.loose.length)] : []),
		...(tree.ignoredFiles.length > 0 ? [t("ignoredFiles", tree.ignoredFiles.length)] : []),
		...(tree.underWay ? [t("underWay")] : []),
		...(tree.chats.length > 0 ? [t("inUse")] : []),
	];
	return (
		<li data-safe={tree.safe ? "yes" : "no"} data-tree={tree.path}>
			<div className={styles.what}>
				<div title={tree.path}>
					{tree.repo} · {tree.label}
				</div>
				<small>
					{[
						tree.chats.length === 0 ? t("noAgent") : t("usedBy", namesOf(tree)),
						t("used", Math.max(0, Math.floor((now - tree.usedAt) / 86_400_000))),
					].join(" · ")}
					{" · "}
					{tree.safe ? (
						t("safe")
					) : (
						<span className={styles.warn}>{(working ? [t("working")] : holds).join(", ")}</span>
					)}
				</small>
			</div>
			<span className={styles.size}>{t("size", tree.size)}</span>
			<Button data-clean="" disabled={working} hierarchy="secondary" onClick={onClean}>
				{t("one")}
			</Button>
		</li>
	);
}

function Ask({
	trees,
	onClose,
	onConfirm,
	t,
}: {
	trees: readonly Tree[];
	onClose: () => void;
	onConfirm: Parameters<typeof ConfirmSheet>[0]["onConfirm"];
	t: T;
}) {
	const [first] = trees;
	if (first === undefined) return null;
	const { uncommitted, ignoredFiles, loose, unpushed, chats, branch } = first;
	const one = trees.length === 1;
	const lost = one ? [...uncommitted, ...ignoredFiles, ...loose] : [];
	const folders = [...new Set(trees.flatMap((tree) => tree.ignoredFolders))];
	return (
		<ConfirmSheet
			act={t(lost.length > 0 ? "loseAll" : "remove")}
			data={{ "data-cleanup-ask": "" }}
			onClose={onClose}
			onConfirm={onConfirm}
			text={lost.length > 0 ? t("askLose") : trees.every((tree) => tree.safe) ? t("askSafe") : ""}
			title={one ? t("askTitle", first.label) : t("askAll", trees.length)}
		>
			{lost.length === 0 ? null : (
				<ul className={styles.lost}>
					{lost.map((name) => (
						<li key={name}>{name}</li>
					))}
				</ul>
			)}
			{!one ? (
				<ul className={styles.lost}>
					{trees.map((tree) => (
						<li key={tree.path}>
							{tree.repo} · {tree.label}
						</li>
					))}
				</ul>
			) : null}
			{one && unpushed.length > 0 && branch !== "" ? (
				<>
					<p>{t("askKept", branch)}</p>
					<ul className={styles.lost}>
						{unpushed.map((name) => (
							<li key={name}>{name}</li>
						))}
					</ul>
				</>
			) : null}
			{one && first.underWay ? <p>{t("underWay")}</p> : null}
			{one && chats.length > 0 ? <p>{t("askChats", namesOf(first))}</p> : null}
			{folders.length === 0 ? null : <p>{t("askFolders", folders.join(", "))}</p>}
		</ConfirmSheet>
	);
}

// ---------------------------------------------------------------- opened from a project's menu, which holds nothing

let wanted = 0;
const told = new Set<() => void>();
export function openCleanup(): void {
	wanted++;
	for (const tell of told) tell();
}
const follow = (tell: () => void) => {
	told.add(tell);
	return () => void told.delete(tell);
};

/** Mounted for the page's life. */
export function CleanupOpener() {
	const now = useSyncExternalStore(follow, () => wanted);
	return now === 0 ? null : <Open key={now} />;
}

function Open() {
	const hold = useHeld(Cleanup, {}, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const links = useLinks();
	const begun = useRef(false);
	useEffect(() => {
		if (held === undefined || begun.current) return;
		begun.current = true;
		void action
			.run((ctx) => held.plain.page({}, ctx))
			.then((result) => {
				if (result.kind === "done")
					links.open({ kind: "thing", workspace: result.value.workspace, thing: result.value.page });
			});
	}, [held, action, links]);
	return null;
}
