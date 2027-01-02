import { Button, IconButton, Modal, TextArea } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { DeleteIcon, EditIcon, ErrorLine, useAction, useMe } from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { type Post, pageSize, type Reply } from "./contract.ts";
import s from "./edit.module.css";
import type { Edit, Patch } from "./edit.ts";
import { batchSize, type Changed, type Target } from "./reaction.ts";

type Source = {
	changes: readonly Changed[];
	read: (args: { targets: Target[] }, ctx: Context) => Promise<readonly Patch[]>;
	write?: (args: Edit, ctx: Context) => Promise<unknown>;
};
export const Edits = createContext<Source | null>(null);
export function useEditVersion() {
	return useContext(Edits)?.changes.at(-1)?.version ?? 0;
}

// Keep loaded ranges and drafts intact. Even a late-arriving page is checked
// against live metadata. Mask stale text until its replacement arrives.
export function useCurrent<T extends Post | Reply>(kind: Target["kind"], items: readonly T[]) {
	const { changes, read } = useContext(Edits)!;
	const { overlap, error } = useAction();
	const [cache, put] = useState(new Map<number, { checked: number; patch?: Patch }>());
	const [attempt, retry] = useState(0);
	const { missing, rows, needed } = useMemo(() => {
		// The live set contains only the most recently changed targets. A reconnect
		// or late page may predate the oldest hint; recheck only loaded IDs in batches.
		const versions = new Map(changes.filter((c) => c.kind === kind).map((c) => [c.id, c.version]));
		const floor = changes.length === pageSize ? changes[0]!.version - 1 : 0;
		const missing: Target[] = [];
		const rows = items.map((item) => {
			const latest = versions.get(item.id);
			const saved = cache.get(item.id);
			const patch = saved?.patch;
			const revision = item.revision ?? 0;
			const known = Math.max(revision, saved?.checked ?? 0, patch?.revision ?? 0);
			if (known < (latest ?? floor)) {
				missing.push({ kind, id: item.id });
				return { ...item, text: "Updating…", mentions: undefined, deleted: true, revision: latest ?? floor };
			}
			if (!patch || patch.revision <= revision) return item;
			return { ...item, revision: patch.revision, text: patch.text, deleted: patch.deleted, mentions: undefined };
		});
		return { missing, rows, needed: missing.map((m) => `${m.id}:${versions.get(m.id) ?? floor}`).join(",") };
	}, [changes, cache, items, kind]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: needed identifies exact missing IDs and revisions, independent of method identity.
	useEffect(() => {
		if (!needed) return;
		let stale = false;
		void overlap(async (ctx) => {
			const next = new Map(cache);
			for (let i = 0; i < missing.length; i += batchSize) {
				const targets = missing.slice(i, i + batchSize);
				const updates = await read({ targets }, ctx);
				if (stale) return;
				const checked = changes.at(-1)?.version ?? 0;
				for (const { id } of targets) next.set(id, { checked });
				for (const row of updates) next.set(row.id, { checked, patch: row });
			}
			put(next);
		});
		return () => {
			stale = true;
		};
	}, [needed, attempt]);
	return {
		rows,
		problem:
			error && needed ? (
				<Button hierarchy="tertiary" onClick={() => retry((n) => n + 1)}>
					Retry message refresh
				</Button>
			) : null,
	};
}
export function EditAction({ message }: { message: Post | Reply }) {
	const me = useMe(),
		write = useContext(Edits)?.write;
	const [mode, set] = useState<"edit" | "delete">();
	const [text, change] = useState("");
	const save = useAction();
	if (!write || message.deleted || me?.kind !== "person" || !("person" in message) || me.person !== message.person)
		return null;
	const deleting = mode === "delete";
	const title = deleting ? "Delete message" : "Edit message";
	return (
		<>
			<IconButton
				density="compact"
				hierarchy="tertiary"
				aria-label="Edit message"
				title="Edit message"
				onClick={() => {
					change(message.text);
					set("edit");
				}}
			>
				<EditIcon />
			</IconButton>
			<IconButton
				density="compact"
				hierarchy="tertiary"
				aria-label="Delete message"
				title="Delete message"
				onClick={() => set("delete")}
			>
				<DeleteIcon />
			</IconButton>
			{mode && (
				<Modal.Root
					open
					onOpenChange={(open) => {
						if (!open && !save.pending) set(undefined);
					}}
				>
					<Modal.Portal>
						<Modal.Backdrop variant="blur" />
						<Modal.Viewport>
							<Modal.Popup aria-label={title} className={s.dialog}>
								<h2>{title}</h2>
								{deleting ? (
									<p>
										Remove the text for everyone? The thread and its links will stay. This can’t be undone.
									</p>
								) : (
									<>
										<TextArea
											aria-label="Message text"
											value={text}
											onChange={(e) => change(e.currentTarget.value)}
											maxLength={4000}
											disabled={save.pending}
										/>
										{!!message.mentions?.length && (
											<p>Mentions become plain text. Saving won’t notify anyone.</p>
										)}
									</>
								)}
								<ErrorLine text={save.error} />
								<footer>
									<Button hierarchy="secondary" disabled={save.pending} onClick={() => set(undefined)}>
										Cancel
									</Button>
									<Button
										disabled={save.pending || (!deleting && (!text.trim() || text === message.text))}
										onClick={async () => {
											const result = await save.run((ctx) =>
												write(
													{
														kind: "root" in message ? "reply" : "post",
														id: message.id,
														revision: message.revision ?? 0,
														...(deleting ? {} : { text }),
													},
													ctx,
												),
											);
											if (result.kind === "done") set(undefined);
										}}
									>
										{deleting ? "Delete" : "Save changes"}
									</Button>
								</footer>
							</Modal.Popup>
						</Modal.Viewport>
					</Modal.Portal>
				</Modal.Root>
			)}
		</>
	);
}
