import { Graph } from "./graph.tsx";
import type { Edge } from "./links.ts";
import { Editor, Reading } from "./editor.tsx";
import { calendar, stats, shift } from "./activity.ts";
import {
	defineFacet,
	Translations,
	PI_WORKSPACE,
} from "@earendil-works/pi-roam/v1";
import {
	thingPage,
	useLinks,
	useSelection,
	useMe,
	MenuBookIcon,
	useHeld,
	useAction,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState, useRef } from "react";
import { page, view, journal, messages, pages, cave } from "./contract.ts";
import s from "./write.module.css";
export default defineFacet((_host, self) => {
	self.contribute(CodingRailSections, [
		{ slot: "header", part: cave.id("open"), order: 6, component: JournalLink },
	]);
	self.contribute(Translations, messages.translations);
	thingPage(self, page, {
		title: messages.message("title"),
		icon: MenuBookIcon,
		views: [
			{
				id: view,
				title: messages.message("title"),
				area: "main",
				component: Writer,
				read: ["ready"],
			},
		],
	});
});
function today() {
	const now = new Date();
	return new Date(+now - now.getTimezoneOffset() * 60000)
		.toISOString()
		.slice(0, 10);
}
const sections = ["Morning Pages", "Scratch"] as const;
function Writer() {
	const hold = useHeld(journal, {}, ["ready"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const [section, choose] =
		useState<(typeof sections)[number]>("Morning Pages");
	const [day, date] = useState(today);
	const [tab, show] = useState<"journal" | "wiki">("journal");
	const [month, setMonth] = useState(today);
	const [path, open] = useState("");
	const [query, search] = useState("");
	const [graph, setGraph] = useState(false);
	const [wiki, got] = useState<{
		paths: readonly string[];
		text: string;
		edges: readonly Edge[];
	}>();
	function visit(id: string) {
		setGraph(false);
		search("");
		if (id.startsWith("Morning Pages/") || id.startsWith("Scratch/")) {
			const d = id.slice(-10);
			date(d);
			setMonth(d);
			toggleHistory(false);
			choose(id.startsWith("Scratch/") ? "Scratch" : "Morning Pages");
			show("journal");
			return;
		}
		open(id);
	}
	const [history, toggleHistory] = useState(false);
	const [focus, setFocus] = useState(false);
	const [generation, reset] = useState(0);
	const [version, refresh] = useState(0);
	const [drafts, edit] = useState<Record<string, string>>({});
	const key = section + day;
	const entry = drafts[key] ?? "";
	const [note, setNote] = useState<{
		key: string;
		text: string;
		days: readonly string[];
	}>();
	const [busy, saving] = useState(false);
	const lock = useRef(false);
	const [status, say] = useState("");
	useEffect(() => {
		if (!held) return;
		let active = true;
		if (tab === "wiki") {
			got(undefined);
			say("");
			void overlap((ctx) => held.plain.wiki({ path }, ctx)).then((res) => {
				if (!active) return;
				if (res.kind === "failed") say("Cannot read this wiki page.");
				else got(res.value);
			});
			return () => {
				active = false;
			};
		}
		setNote(undefined);
		say("");
		void overlap((ctx) => held.plain.read({ section, day }, ctx)).then(
			(res) => {
				if (!active) return;
				if (res.kind === "failed") say("Unable to open page. Try Refresh.");
				else setNote({ key, ...res.value });
			},
		);
		return () => {
			active = false;
		};
	}, [held, overlap, section, day, key, version, tab, path]);
	const current = note?.key === key ? note : undefined;
	async function save() {
		if (!current || !held || lock.current || !entry.trim()) return;
		lock.current = true;
		saving(true);
		say("Saving…");
		try {
			const res = await overlap((ctx) =>
				held.plain.append({ section, day, base: current.text, entry }, ctx),
			);
			if (res.kind === "failed") {
				say(
					"Check the page with Refresh before retrying. Your draft is still here.",
				);
				return;
			}
			setNote({
				key,
				text: res.value,
				days: [...new Set([day, ...current.days])].sort().reverse(),
			});
			edit((d) => ({ ...d, [key]: "" }));
			reset((v) => v + 1);
			say("Saved to The Cave");
		} finally {
			lock.current = false;
			saving(false);
		}
	}
	return (
		<main className={s.paper} data-focus={focus}>
			<fieldset disabled={busy}>
				<nav>
					{sections.map((x) => (
						<button
							key={x}
							aria-pressed={tab === "journal" && section === x}
							onClick={() => {
								choose(x);
								show("journal");
							}}
						>
							{x}
						</button>
					))}
					<button aria-pressed={tab === "wiki"} onClick={() => show("wiki")}>
						Wiki
					</button>
					{tab === "journal" && (
						<button
							aria-pressed={history}
							onClick={() => {
								toggleHistory(!history);
								setMonth(day);
							}}
						>
							History
							{current ? ` · ${stats(current.days, today()).current}d` : ""}
						</button>
					)}
					<button
						aria-label="Refresh"
						title="Refresh from disk"
						onClick={() => refresh((v) => v + 1)}
					>
						↻
					</button>
				</nav>
				{tab === "wiki" ? (
					<section className={s.wiki}>
						<div className={s.dateline}>
							<h1>Wiki</h1>
							<nav>
								<button aria-pressed={!graph} onClick={() => setGraph(false)}>
									Pages
								</button>
								<button
									aria-pressed={graph}
									onClick={() => {
										setGraph(true);
										search("");
									}}
								>
									Graph
								</button>
							</nav>
						</div>
						{path && !graph && (
							<button
								onClick={() => {
									open("");
									search("");
								}}
							>
								‹ All pages
							</button>
						)}
						<input
							aria-label="Find wiki pages"
							type="search"
							placeholder="Find a page or topic…"
							value={query}
							onChange={(e) => search(e.target.value)}
						/>
						<small>
							{wiki
								? `${wiki.paths.length} pages · Read only`
								: status || "Opening…"}
						</small>
						{graph ? (
							wiki && (
								<Graph
									paths={wiki.paths}
									edges={wiki.edges}
									query={query}
									visit={visit}
									initial={path}
								/>
							)
						) : (
							<>
								<div className={s.library} hidden={!!path && !query}>
									{wiki?.paths
										.filter((x) =>
											x.toLowerCase().includes(query.toLowerCase()),
										)
										.map((x) => (
											<button
												key={x}
												aria-pressed={x === path}
												onClick={() => {
													open(x);
													search("");
												}}
											>
												{x}
											</button>
										))}
								</div>
								{wiki && path ? (
									<Reading
										text={wiki.text}
										link={(target) => {
											const name =
												target
													.split("#")[0]
													?.replace(/^wiki\//, "")
													.replace(/\.md$/, "") ?? "";
											const linked = wiki.paths.find(
												(x) => x === name || x.endsWith("/" + name),
											);
											const match =
												/^(?:Morning Pages\/|Scratch\/)?(Scratch )?(\d{4}-\d\d-\d\d)$/.exec(
													name,
												);
											if (linked) {
												open(linked);
												search("");
											} else if (match?.[2]) {
												choose(match[1] ? "Scratch" : "Morning Pages");
												date(match[2]);
												setMonth(match[2]);
												show("journal");
												toggleHistory(false);
											} else search(name);
										}}
									/>
								) : (
									<p>
										Choose a page to read it. Follow a dated link to open the
										original entry.
									</p>
								)}
								{wiki && path && (
									<div className={s.legend}>
										<strong>Backlinks</strong>
										{wiki.edges.some((e) => e.to === path) ? (
											wiki.edges
												.filter((e) => e.to === path)
												.map((e) => (
													<button key={e.from} onClick={() => visit(e.from)}>
														{e.from}
													</button>
												))
										) : (
											<small>No incoming links</small>
										)}
									</div>
								)}
							</>
						)}
					</section>
				) : (
					<>
						{current && history && (
							<section className={s.rhythm}>
								<div className={s.stats}>
									{Object.entries(stats(current.days, today())).map(
										([name, count]) => (
											<div key={name}>
												<b>{count}</b>
												<small>
													{
														{
															current: "Day streak",
															best: "Longest streak",
															total: "Days written",
															month: "This month",
														}[name]
													}
												</small>
											</div>
										),
									)}
								</div>
								<nav>
									<button
										aria-label="Previous month"
										onClick={() =>
											setMonth(shift(month.slice(0, 7) + "-01", -1))
										}
									>
										‹
									</button>
									<strong>
										{new Date(month + "T12:00").toLocaleDateString(undefined, {
											month: "long",
											year: "numeric",
										})}
									</strong>
									<button
										aria-label="Next month"
										onClick={() =>
											setMonth(shift(month.slice(0, 7) + "-01", 32))
										}
									>
										›
									</button>
									<button
										onClick={() => {
											date(today());
											setMonth(today());
											toggleHistory(false);
										}}
									>
										Today
									</button>
								</nav>
								{history && (
									<div className={s.calendar}>
										{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
											<small key={i}>{d}</small>
										))}
										{calendar(month).map((d) => (
											<button
												key={d}
												data-written={current.days.includes(d)}
												data-muted={d.slice(0, 7) !== month.slice(0, 7)}
												aria-label={
													d + (current.days.includes(d) ? " · entry" : "")
												}
												aria-pressed={d === day}
												onClick={() => {
													date(d);
													toggleHistory(false);
													setMonth(d);
												}}
											>
												{Number(d.slice(-2))}
											</button>
										))}
									</div>
								)}
							</section>
						)}
						<div className={s.dateline}>
							<h1>
								{new Date(day + "T12:00").toLocaleDateString(undefined, {
									weekday: "long",
									month: "long",
									day: "numeric",
									year: "numeric",
								})}
							</h1>
							<button
								aria-pressed={focus}
								onClick={() => {
									setFocus(!focus);
									toggleHistory(false);
								}}
							>
								{focus ? "Exit Zen" : "Zen"}
							</button>
						</div>
						{current?.text && <Reading text={current.text} />}
						{current && (
							<Editor
								key={key + ":" + generation}
								initial={entry}
								disabled={busy}
								label={section}
								change={(value) => {
									edit((d) => ({ ...d, [key]: value }));
									say("");
								}}
								save={save}
							/>
						)}
						<footer>
							<small role="status">
								{entry.trim()
									? `${entry.trim().split(/\s+/).length} words · `
									: ""}
								{status ||
									(entry
										? "Unsaved · ⌘ Enter to save"
										: current
											? "⌘ Enter to save"
											: "Opening…")}
							</small>
							<button
								disabled={!current || !entry.trim()}
								onClick={() => void save()}
							>
								{current?.text ? "Append entry" : "Save entry"}
							</button>
						</footer>
					</>
				)}
			</fieldset>
		</main>
	);
}
import { ButtonLink } from "@earendil-works/elanor-react";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
function JournalLink() {
	const me = useMe();
	const links = useLinks();
	const result = useSelection(pages, { workspace: PI_WORKSPACE });
	const row = result.kind === "ready" ? result.rows[0] : undefined;
	if (!row || me?.kind !== "person" || !me.owner) return null;
	return (
		<ButtonLink
			hierarchy="tertiary"
			iconStart={<MenuBookIcon />}
			href={links.href({
				kind: "thing",
				workspace: row.parent,
				thing: row.row,
			})}
		>
			Journal
		</ButtonLink>
	);
}
