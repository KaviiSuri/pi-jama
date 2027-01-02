import { Button, CopyButton, Search } from "@earendil-works/elanor-react";
import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SheetFrame, useAction, useHeldEach, useLinks } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { app } from "./contract.ts";
import { messageRoute } from "./message-route.ts";
import s from "./search.module.css";
import { Find, firstPage, type Results } from "./search.ts";

type Room = { workspace: WorkspaceId; name: string };
type Source = Room & {
	revision: number;
	search: (args: Omit<Results, "hits"> & { text: string }, ctx: Context) => Promise<Results>;
};
export function SearchSheet({ rooms, close }: { rooms: Room[]; close: () => void }) {
	const [value, set] = useState("");
	const [query, submit] = useState("");
	const text = value.trim();
	useEffect(() => {
		const timer = setTimeout(() => submit(text), 300);
		return () => clearTimeout(timer);
	}, [text]);
	return (
		<SheetFrame title="Search Adda" onClose={close}>
			<div className={s.body}>
				<Search
					aria-label="Search messages"
					placeholder="Search channels and direct messages"
					value={value}
					maxLength={100}
					onChange={(e) => set(e.currentTarget.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") submit(text);
					}}
				/>
				{text && text === query ? <Matches key={text} rooms={rooms} text={text} close={close} /> : null}
			</div>
		</SheetFrame>
	);
}
function Matches({ rooms, text, close }: { rooms: Room[]; text: string; close: () => void }) {
	const holds = useHeldEach(
		Find,
		rooms.map(({ workspace }) => ({ workspace })),
		["revision"],
	);
	const sources: Source[] = [];
	for (const [i, hold] of holds.entries())
		if (hold.kind === "ready")
			sources.push({ ...rooms[i]!, revision: hold.held.data.revision, search: hold.held.plain.search });
	// A lost hold or a removed room discards the whole visit, even pending results.
	if (holds.some((h) => h.kind === "loading")) return <p>Searching…</p>;
	return (
		<Pages
			key={sources.map((r) => `${r.workspace}:${r.revision}`).join(":")}
			sources={sources}
			text={text}
			close={close}
		/>
	);
}
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function Pages({ sources, text, close }: { sources: Source[]; text: string; close: () => void }) {
	const links = useLinks();
	const [pages, set] = useState<Map<WorkspaceId, Results>>();
	const action = useAction();
	async function load() {
		const result = await action.overlap(async (c) => {
			const next = new Map(pages);
			const queue = sources.values();
			async function worker() {
				for (const room of queue) {
					const prev = pages?.get(room.workspace);
					const { posts, replies } = prev ?? firstPage;
					if (posts === null && replies === null) continue;
					const page = await room.search({ posts, replies, text }, c);
					next.set(room.workspace, { ...page, hits: [...(prev?.hits ?? []), ...page.hits] });
				}
			}
			await Promise.all(Array.from({ length: Math.min(4, sources.length) }, worker));
			return next;
		});
		if (result.kind === "done") set(result.value);
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: a visit is keyed by query and admitted rooms.
	useEffect(() => {
		void load();
	}, []);
	const more = pages && Array.from(pages.values()).some((p) => p.posts !== null || p.replies !== null);
	const hits = sources
		.flatMap((room) => pages?.get(room.workspace)?.hits.map((hit) => ({ room, hit })) ?? [])
		.sort((a, b) => b.hit.at - a.hit.at);
	return (
		<div className={s.results}>
			{hits.map(({ room, hit }) => {
				const target = { kind: "workspace" as const, workspace: room.workspace };
				const dest = { kind: "app" as const, app, piece: messageRoute.format(hit) };
				const href = links.href(target, dest);
				return (
					<div className={s.row} key={`${room.workspace}:${hit.root}:${hit.reply}`}>
						<a
							href={href}
							onClick={(e) => {
								if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
								e.preventDefault();
								close();
								links.open(target, dest);
							}}
						>
							<small>
								{room.name} · {hit.reply ? "Reply · " : ""}
								{when.format(hit.at)}
							</small>
							<div>
								<strong>
									{hit.name}
									{hit.bot ? " · Bot" : ""}
								</strong>{" "}
								{hit.excerpt}
							</div>
						</a>
						<CopyButton aria-label="Copy message link" value={() => new URL(href, location.href).href} />
					</div>
				);
			})}
			<ErrorLine text={action.error} />
			<output>
				{action.pending ? "Searching…" : pages && !hits.length && !more ? "No matching messages" : null}
			</output>
			{(more || action.error) && (
				<Button hierarchy="secondary" disabled={action.pending} onClick={load}>
					{action.error ? "Retry" : "Search further back"}
				</Button>
			)}
		</div>
	);
}
