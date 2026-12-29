import { useState } from "react";
import type { Entry, Hit } from "./contract.ts";
import styles from "./memory.module.css";
export type Filter = { project: string; query: string; offset: number };
export function Panel({
	projects,
	rows,
	filter,
	versions,
	busy,
	list,
	open,
	save,
	remove,
	restore,
}: {
	projects: readonly { id: string; name: string }[];
	rows: readonly Hit[];
	filter: Filter;
	versions: readonly Entry[];
	busy: boolean;
	list: (filter: Filter) => void;
	open: (id: string) => void;
	save: (entry: Entry) => void;
	restore: (entry: Entry) => void;
	remove: (entry: Entry) => void;
}) {
	const [query, setQuery] = useState("");
	const [confirm, setConfirm] = useState(false);
	const [editing, setEditing] = useState(false);
	const current = versions[0];
	function reset() {
		setConfirm(false);
		setEditing(false);
	}
	const page = (offset: number) => {
		reset();
		list({ ...filter, offset });
	};
	return (
		<main className={styles.page}>
			<header>
				<h1>Memory</h1>
				<span>Stored on this device</span>
			</header>
			<fieldset disabled={busy || editing || confirm}>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						list({ ...filter, query, offset: 0 });
					}}
				>
					<select
						aria-label="Memory scope"
						value={filter.project}
						onChange={(e) => list({ project: e.target.value, query, offset: 0 })}
					>
						<option value="">Global</option>
						{projects.map((p) => (
							<option key={p.id} value={p.id}>
								{p.name}
							</option>
						))}
					</select>
					<input
						type="search"
						maxLength={200}
						placeholder="Search summaries and details"
						aria-label="Search memories"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
					<button type="submit">Search</button>
				</form>
			</fieldset>
			<div className={styles.layout}>
				<fieldset disabled={busy || editing || confirm}>
					<section className={styles.list}>
						{rows.length === 0 ? (
							<p>
								{busy
									? "Loading…"
									: filter.query
										? "No memories match this search."
										: "No memories here yet. Ask your agent to remember a preference or project decision."}
							</p>
						) : (
							rows.map((row) => (
								<button
									type="button"
									key={row.id}
									aria-pressed={current?.id === row.id}
									onClick={() => open(row.id)}
								>
									<small>
										{row.archived ? "Archived · " : row.pinned ? "★ Pinned · " : ""}
										{new Date(row.updated).toLocaleDateString()}
									</small>
									{row.summary}
								</button>
							))
						)}
					</section>
					<nav>
						{filter.offset > 0 && (
							<button type="button" onClick={() => page(filter.offset - 30)}>
								Previous
							</button>
						)}
						{rows.length === 30 && (
							<button type="button" onClick={() => page(filter.offset + 30)}>
								Next
							</button>
						)}
					</nav>
				</fieldset>
				{current ? (
					<fieldset disabled={busy} key={`${current.id}-${current.revision}`}>
						{editing ? (
							<form
								className={styles.editor}
								onSubmit={(e) => {
									e.preventDefault();
									const data = new FormData(e.currentTarget);
									save({
										...current,
										summary: String(data.get("summary")),
										details: String(data.get("details")),
									});
									reset();
								}}
							>
								<label>
									Summary
									<input name="summary" maxLength={400} required defaultValue={current.summary} />
								</label>
								<label>
									Details
									<textarea name="details" maxLength={16000} rows={9} defaultValue={current.details} />
								</label>
								<nav>
									<button type="submit">Save changes</button>
									<button type="button" onClick={reset}>
										Cancel
									</button>
								</nav>
							</form>
						) : (
							<article>
								<small>
									Revision {current.revision} · {new Date(current.updated).toLocaleString()}
								</small>
								<h2>{current.summary}</h2>
								<small>
									{[
										current.archived ? "Archived" : "",
										current.kind,
										current.topic,
										current.tags,
										`Importance ${current.importance}`,
									]
										.filter(Boolean)
										.join(" · ")}
								</small>
								<p>{current.details || "No additional details."}</p>
								<small>
									{current.reason || "Saved"} ·{" "}
									{current.source === "owner"
										? "Owner"
										: current.source
											? `Session ${current.source.slice(-8)}`
											: "Earlier record"}
								</small>
								{confirm ? (
									<>
										<strong>Delete this memory and all its revisions?</strong>
										<nav>
											<button
												type="button"
												className={styles.danger}
												onClick={() => {
													remove(current);
													reset();
												}}
											>
												Delete permanently
											</button>
											<button type="button" onClick={reset}>
												Cancel
											</button>
										</nav>
									</>
								) : (
									<nav>
										{current.archived ? (
											<button type="button" onClick={() => restore(current)}>
												Restore
											</button>
										) : (
											<>
												<button type="button" onClick={() => setEditing(true)}>
													Edit
												</button>
												<button type="button" onClick={() => save({ ...current, pinned: !current.pinned })}>
													{current.pinned ? "Unpin" : "Pin"}
												</button>
											</>
										)}
										<button type="button" className={styles.danger} onClick={() => setConfirm(true)}>
											Delete
										</button>
									</nav>
								)}
								<h3>History</h3>
								{versions.length === 1 ? (
									<small>No earlier revisions</small>
								) : (
									versions.slice(1).map((v) => (
										<details key={v.revision}>
											<summary>
												Revision {v.revision} · {new Date(v.updated).toLocaleString()}
												{v.pinned ? " · Pinned" : ""}
											</summary>
											<strong>{v.summary}</strong>
											<p>{v.details}</p>
											<small>
												{[
													v.archived ? "Archived" : "",
													v.reason,
													v.source,
													v.kind,
													v.tags,
													`Importance ${v.importance}`,
												]
													.filter(Boolean)
													.join(" · ")}
											</small>
										</details>
									))
								)}
							</article>
						)}
					</fieldset>
				) : rows.length > 0 ? (
					<p>Select a memory to see its details and history.</p>
				) : null}
			</div>
		</main>
	);
}
