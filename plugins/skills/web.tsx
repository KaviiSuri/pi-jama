import { Button, Heading } from "@earendil-works/elanor-react";
import { collect, defineFacet, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import {
	BuildIcon,
	ErrorLine,
	thingPage,
	useAction,
	useHeld,
	useLinks,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useState } from "react";
import {
	type Change,
	type File,
	type Hit,
	Library,
	LibraryPages,
	messages,
	Page,
	type Place,
	type Row,
	skills,
	View,
} from "./contract.ts";
import styles from "./skills.module.css";

const scopes: Record<string, string> = {
	project: "Project · Pi only",
	repo: "Project · Shared",
	pi: "Global · Pi only",
	home: "Global · Shared",
};
const folders: Record<string, string> = {
	project: ".pi/skills",
	repo: ".agents/skills",
	pi: "~/.config/pi/skills",
	home: "~/.agents/skills",
};
const key = (row: Row) => `${row.scope}/${row.id}`;
type Draft = {
	dirty?: boolean;
	row?: Row;
	id: string;
	source: string;
	revision: string;
	files: readonly File[];
	before?: readonly File[];
	stamp: string;
	modified: boolean;
};
function Screen() {
	const hold = useHeld(Library, {}, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const api = held?.plain;
	const { pending, error, run } = useAction(held);
	const [places, setPlaces] = useState<readonly Place[]>([]);
	const [project, setProject] = useState("");
	const [rows, setRows] = useState<readonly Row[]>();
	const [scope, setScope] = useState("pi");
	const [tab, setTab] = useState("Installed");
	const [query, setQuery] = useState("");
	const [source, setSource] = useState("");
	const [name, setName] = useState("");
	const [hits, setHits] = useState<readonly Hit[]>();
	const [draft, setDraft] = useState<Draft>();
	const [path, setPath] = useState("SKILL.md");
	const [target, setTarget] = useState("");
	const [confirm, setConfirm] = useState("");
	const [notice, setNotice] = useState("");
	useEffect(() => {
		if (!api) return;
		void run(async (ctx) => {
			const items = await api.list({ project: "" }, ctx);
			setRows(items);
			setPlaces(await api.places({}, ctx));
		});
	}, [api, run]);
	if (!api)
		return (
			<p>
				{hold.kind === "loading"
					? "Opening skill library…"
					: "The skill library is available to the owner on This device."}
			</p>
		);
	const destinations = Object.keys(scopes).filter((s) => project || s === "home" || s === "pi");
	const open = (next?: Draft) => {
		setDraft(next);
		setPath("SKILL.md");
		setConfirm("");
		setTarget("");
		setNotice("");
	};
	const reload = (folder: string) =>
		run(async (ctx) => {
			const items = await api.list({ project: folder }, ctx);
			setRows(items);
			setProject(folder);
			if (folder !== project) setScope(folder ? "project" : "pi");
			setPlaces(await api.places({}, ctx));
		});
	const read = (row: Row) =>
		run(async (ctx) =>
			open({
				...(await api.read({ project, scope: row.scope, id: row.id }, ctx)),
				row,
				id: row.id,
				source: row.source,
				revision: row.revision,
			}),
		);
	const preview = (from: string, skill: string, existing?: Draft) =>
		run(async (ctx) => {
			const data = await api.preview({ source: from.trim(), name: skill.trim() }, ctx);
			open({
				...data,
				id: existing?.id ?? data.name,
				row: existing?.row,
				before: existing?.files,
				stamp: existing?.stamp ?? "",
				modified: existing?.modified ?? false,
			});
		});
	const change = (d: Draft, action: Change["action"]) =>
		run(async (ctx) => {
			const to = d.row?.scope ?? scope;
			await api.change(
				{
					action,
					project,
					scope: to,
					id: d.id,
					stamp: d.stamp,
					files: ["save", "create", "update"].includes(action) ? [...d.files] : [],
					source: d.source,
					revision: d.revision,
					target,
				},
				ctx,
			);
			open();
			setTab("Installed");
			setQuery("");
			setNotice(
				`${d.id} · ${{ create: "Added", save: "Saved", enable: "Enabled", disable: "Disabled", remove: "Removed", copy: "Copied", move: "Moved", update: "Updated" }[action]} · ${scopes[action === "copy" || action === "move" ? target : to]}`,
			);
			setRows(await api.list({ project }, ctx));
		});
	const visible = rows
		?.filter((r) =>
			`${r.name} ${r.description} ${r.source} ${scopes[r.scope]}`.toLowerCase().includes(query.trim().toLowerCase()),
		)
		.sort((a, b) => a.name.localeCompare(b.name));
	const options = destinations.map((s) => (
		<option key={s} value={s}>
			{scopes[s]}
		</option>
	));
	const row = draft?.row;
	const review = Boolean(draft && ((!row && draft.source) || draft.before));
	const selected = draft?.files.find((f) => f.path === path);
	const before = draft?.before?.find((f) => f.path === path);
	const paths = [...new Set([...(draft?.files ?? []), ...(draft?.before ?? [])].map((f) => f.path))];
	const unchanged =
		draft?.before &&
		paths.every((p) => draft.files.find((f) => f.path === p)?.text === draft.before?.find((f) => f.path === p)?.text);
	const search = () => run(async (ctx) => setHits(await api.search({ query: query.trim() }, ctx)));
	return (
		<main data-skill-library="" className={styles.page}>
			<header>
				<Heading level={1} size={3}>
					Skill library
				</Heading>
				{draft ? (
					<Button
						disabled={pending}
						hierarchy="tertiary"
						onClick={() => (draft.dirty ? setConfirm("discard") : open())}
					>
						Back to {tab.toLowerCase()}
					</Button>
				) : (
					<>
						<select
							disabled={pending}
							aria-label="Project on This device"
							value={project}
							onChange={(e) => void reload(e.target.value)}
						>
							<option value="">Global</option>
							{places.map((p) => (
								<option key={`${p.folder}/${p.name}`} value={p.folder}>
									{p.name}
								</option>
							))}
						</select>
						<Button hierarchy="tertiary" disabled={pending} onClick={() => void reload(project)}>
							Refresh
						</Button>
					</>
				)}
			</header>
			<small>
				{project || "This device"} · {pending ? "Working…" : notice || "Use @ in chat to mention a skill."}
			</small>
			<ErrorLine text={error} />
			{confirm === "discard" ? (
				<nav>
					Discard unsaved changes?
					<Button hierarchy="secondary" onClick={() => setConfirm("")}>
						Keep editing
					</Button>
					<Button hierarchy="primary" onClick={() => open()}>
						Discard
					</Button>
				</nav>
			) : null}
			<fieldset disabled={pending}>
				{!draft ? (
					<>
						<nav>
							{["Installed", "Discover", "Import"].map((t) => (
								<Button
									key={t}
									hierarchy="tertiary"
									aria-pressed={tab === t}
									onClick={() => {
										setTab(t);
										setQuery("");
										setNotice("");
										setHits(undefined);
									}}
								>
									{t}
								</Button>
							))}
							<Button
								hierarchy="secondary"
								onClick={() =>
									open({
										id: "",
										source: "",
										revision: "",
										stamp: "",
										modified: false,
										files: [{ path: "SKILL.md", text: "---\ndescription: \n---\n\n" }],
									})
								}
							>
								New skill
							</Button>
						</nav>
						{tab === "Installed" ? (
							<>
								<input
									type="search"
									aria-label="Filter skills"
									placeholder={`Filter ${rows?.length ?? ""} skills by name, scope or source`}
									value={query}
									onChange={(e) => setQuery(e.target.value)}
								/>
								<small>
									Folder precedence is shown before the switches in Skills settings. Shared folders also affect
									other agents.
								</small>
								{visible?.length === 0 ? <p>No matching skills.</p> : null}
								{visible?.map((r) => {
									const first = rows?.find((other) => other.name === r.name && !other.disabled);
									return (
										<button className={styles.item} key={key(r)} type="button" onClick={() => void read(r)}>
											<strong>{r.name}</strong>
											<small>
												{r.disabled ? "Disabled · " : first && first !== r ? "Shadowed · " : ""}
												{scopes[r.scope]}
											</small>
											<span>{r.description || "Missing description"}</span>
											{r.source ? (
												<small>
													{r.source} {r.revision.slice(0, 8)}
												</small>
											) : null}
										</button>
									);
								})}
							</>
						) : tab === "Discover" ? (
							<>
								<form
									onSubmit={(e) => {
										e.preventDefault();
										void search();
									}}
								>
									<input
										type="search"
										aria-label="Search skills.sh"
										placeholder="Search skills.sh"
										value={query}
										onChange={(e) => setQuery(e.target.value)}
									/>
									<Button type="submit" hierarchy="primary">
										Search
									</Button>
								</form>
								{hits?.length === 0 ? <p>No matches. Try a shorter search.</p> : null}
								{hits?.map((h) => (
									<button
										type="button"
										className={styles.item}
										key={`${h.source}/${h.name}`}
										onClick={() => void preview(h.source, h.name)}
									>
										<strong>{h.name}</strong>
										<small>{h.installs.toLocaleString()} installs</small>
										<span>{h.source}</span>
									</button>
								))}
							</>
						) : (
							<>
								<label>
									skills.sh link, GitHub repository or local skill folder
									<input
										placeholder="owner/repo or /absolute/path"
										value={source}
										onChange={(e) => setSource(e.target.value)}
									/>
								</label>
								<label>
									Skill name
									<input
										placeholder="Required for GitHub repositories"
										value={name}
										onChange={(e) => setName(e.target.value)}
									/>
								</label>
								<Button
									hierarchy="primary"
									disabled={!source.trim()}
									onClick={() => void preview(source, name)}
								>
									Preview files
								</Button>
							</>
						)}
					</>
				) : (
					<>
						{row || review ? (
							<Heading level={2} size={2}>
								{draft.id}
							</Heading>
						) : (
							<label>
								Folder name
								<input
									placeholder="my-skill"
									value={draft.id}
									onChange={(e) => setDraft({ ...draft, dirty: true, id: e.target.value })}
								/>
							</label>
						)}
						{row ? (
							<small>{row.path}</small>
						) : (
							<label>
								Install in
								<select value={scope} onChange={(e) => setScope(e.target.value)}>
									{options}
								</select>
								{folders[scope]}/{draft.id}
							</label>
						)}
						{draft.source ? (
							<small>
								{draft.source} · {draft.revision || "Unknown revision"}
							</small>
						) : null}
						{review ? (
							<p>
								Review all {draft.files.length} files. Skills can instruct agents to run commands. Only install
								code you trust.
							</p>
						) : null}
						{draft.modified ? (
							<p>
								Local edits or an unverified source. You can compare files, but updating in place is blocked.
							</p>
						) : null}
						<select aria-label="Skill file" value={path} onChange={(e) => setPath(e.target.value)}>
							{paths.map((p) => {
								const a = draft.before?.find((f) => f.path === p);
								const b = draft.files.find((f) => f.path === p);
								return (
									<option key={p} value={p}>
										{p}
										{!draft.before
											? ""
											: !a
												? " · added"
												: !b
													? " · removed"
													: a.text !== b.text
														? " · changed"
														: " · unchanged"}
									</option>
								);
							})}
						</select>
						<div className={styles.files}>
							{draft.before ? (
								<label>
									Installed
									<textarea readOnly value={before?.text ?? ""} />
								</label>
							) : null}
							<label>
								{draft.before ? "Upstream" : review ? "Preview" : "Edit"}
								<textarea
									spellCheck={false}
									readOnly={!!review}
									value={selected?.text ?? ""}
									onChange={(e) =>
										setDraft({
											...draft,
											dirty: true,
											files: draft.files.map((f) => (f.path === path ? { path, text: e.target.value } : f)),
										})
									}
								/>
							</label>
						</div>
						<nav>
							<Button
								hierarchy="primary"
								disabled={
									!draft.id ||
									unchanged ||
									!!(draft.before && draft.modified) ||
									!!(row && !review && !draft.dirty)
								}
								onClick={() => void change(draft, draft.before ? "update" : row ? "save" : "create")}
							>
								{unchanged
									? "Up to date"
									: draft.before
										? "Apply update"
										: row
											? "Save"
											: review
												? "Install"
												: "Create"}
							</Button>
							{row && !review && !draft.dirty ? (
								<>
									<Button
										hierarchy="secondary"
										onClick={() => void change(draft, row.disabled ? "enable" : "disable")}
									>
										{row.disabled ? "Enable" : "Disable"}
									</Button>
									{row.source ? (
										<Button hierarchy="secondary" onClick={() => void preview(row.source, row.id, draft)}>
											Check for updates
										</Button>
									) : null}
									<Button hierarchy="tertiary" onClick={() => setConfirm("remove")}>
										Uninstall
									</Button>
								</>
							) : null}
						</nav>
						{row && !review && !draft.dirty ? (
							<nav>
								<select aria-label="Copy or move to" value={target} onChange={(e) => setTarget(e.target.value)}>
									<option value="">Other folder…</option>
									{destinations
										.filter((s) => s !== row.scope)
										.map((s) => (
											<option value={s} key={s}>
												{scopes[s]}
											</option>
										))}
								</select>
								<Button hierarchy="secondary" disabled={!target} onClick={() => void change(draft, "copy")}>
									Copy
								</Button>
								<Button hierarchy="secondary" disabled={!target} onClick={() => void change(draft, "move")}>
									Move
								</Button>
							</nav>
						) : null}
						{confirm === "remove" && !draft.dirty ? (
							<nav>
								Remove {row?.path}? A recovery copy stays in ~/.agents/.skill-backups/.
								<Button hierarchy="secondary" onClick={() => setConfirm("")}>
									Cancel
								</Button>
								<Button hierarchy="primary" onClick={() => void change(draft, "remove")}>
									Confirm uninstall
								</Button>
							</nav>
						) : null}
					</>
				)}
			</fieldset>
		</main>
	);
}
function Shortcut() {
	const links = useLinks();
	const things = useSelection(LibraryPages, { workspace: PI_WORKSPACE, screen: LibraryPages.name });
	const row = things.kind === "ready" ? things.rows[0] : undefined;
	return row ? (
		<Button
			iconStart={<BuildIcon />}
			hierarchy="tertiary"
			onClick={() => links.open({ kind: "thing", workspace: row.parent!, thing: row.row })}
		>
			Skill library
		</Button>
	) : null;
}
export default defineFacet((_host, self) => {
	collect(self, CodingRailSections, [
		{
			slot: "header",
			part: skills.id("shortcut"),
			order: 4,
			component: ({ model }) => (model.thingsShown === "none" ? <Shortcut /> : null),
		},
	]);
	thingPage(self, Page, {
		title: messages.message("title"),
		icon: BuildIcon,
		views: [{ id: View, title: messages.message("title"), area: "main", component: Screen }],
	});
	self.contribute(Translations, messages.translations);
});
