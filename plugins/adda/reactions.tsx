import type { Context } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import type { Post, Reply } from "./contract.ts";
import { batchSize, type Changed, emojis, type SetReaction, type Summary, type Target } from "./reaction.ts";
import s from "./reactions.module.css";
import { VoiceAction } from "./voice-action.tsx";

type Source = {
	change: Changed | null;
	read: (args: { targets: Target[] }, ctx: Context) => Promise<readonly Summary[]>;
	write: ((args: SetReaction, ctx: Context) => Promise<unknown>) | undefined;
};
export const ReactionSource = createContext<Source | null>(null);
const Counts = createContext<ReadonlyMap<string, Summary[]>>(new Map());
function target(message: Post | Reply): Target {
	return { kind: "root" in message ? "reply" : "post", id: message.id };
}
function key({ kind, id }: Target) {
	return `${kind}:${id}`;
}

// Read only rendered messages. A skipped version means another target may
// have changed too, so refresh the loaded pages rather than trusting the hint.
export function ReactionFeed({ items, children }: { items: readonly (Post | Reply)[]; children: ReactNode }) {
	const source = useContext(ReactionSource)!;
	const { overlap, error } = useAction();
	const [{ counts, version }, setSnapshot] = useState({ counts: new Map<string, Summary[]>(), version: -1 });
	const [retry, reload] = useState(0);
	const revision = source.change?.version ?? 0;
	const ids = items.map((m) => key(target(m))).join(",");
	// biome-ignore lint/correctness/useExhaustiveDependencies: ids and revision describe the complete snapshot; method identities and message text do not affect it.
	useEffect(() => {
		let stale = false;
		const changed = source.change && key(source.change);
		const next = new Map<string, Summary[]>();
		const needed: Target[] = [];
		for (const message of items) {
			const item = target(message),
				id = key(item);
			const previous = counts.get(id);
			if (previous && (revision === version || (revision === version + 1 && id !== changed))) next.set(id, previous);
			else {
				needed.push(item);
				next.set(id, []);
			}
		}
		async function load() {
			for (let i = 0; i < needed.length; i += batchSize) {
				const targets = needed.slice(i, i + batchSize);
				const page = await overlap((ctx) => source.read({ targets }, ctx));
				if (stale || page.kind !== "done") return;
				for (const row of page.value) next.get(key(row))?.push(row);
			}
			setSnapshot({ version: revision, counts: next });
		}
		void load();
		return () => {
			stale = true;
		};
	}, [ids, revision, retry]);
	return (
		<Counts.Provider value={counts}>
			{error && (
				<>
					<ErrorLine text={error} />
					<button type="button" onClick={() => reload((n) => n + 1)}>
						Reload reactions
					</button>
				</>
			)}
			{children}
		</Counts.Provider>
	);
}

function openPicker(dialog: HTMLDialogElement | null) {
	dialog?.showModal();
}
export function Reactions({ message, children }: { message: Post | Reply; children?: ReactNode }) {
	const { write } = useContext(ReactionSource)!;
	const item = target(message);
	const counts = useContext(Counts).get(key(item));
	const [open, show] = useState(false);
	const save = useAction();
	if (!write && !counts?.length && !children) return <VoiceAction message={message} />;
	function toggle(emoji: Summary["emoji"]) {
		if (!write || !counts || save.pending) return;
		show(false);
		const active = !counts.some((r) => r.emoji === emoji && r.active);
		void save.run((ctx) => write({ ...item, emoji, active }, ctx));
	}
	return (
		<div className={s.actions}>
			{counts?.map(({ emoji, count, active }) => (
				<button
					className={s.chip}
					type="button"
					key={emoji}
					disabled={!write || save.pending}
					aria-pressed={active}
					onClick={() => toggle(emoji)}
				>
					{emoji} {count}
				</button>
			))}
			{write && (
				<>
					<button
						type="button"
						aria-label="Add reaction"
						title="Add reaction"
						disabled={!counts || save.pending}
						className={s.add}
						onClick={() => show(true)}
					>
						☺<sup>+</sup>
					</button>
					{open && (
						<dialog ref={openPicker} onClose={() => show(false)} aria-label="Add reaction" className={s.picker}>
							<div>
								<strong>Add reaction</strong>
								<button type="button" aria-label="Close" onClick={() => show(false)}>
									×
								</button>
							</div>
							<div>
								{emojis.map((emoji) => (
									<button
										type="button"
										key={emoji}
										aria-pressed={!!counts?.some((r) => r.emoji === emoji && r.active)}
										onClick={() => toggle(emoji)}
									>
										{emoji}
									</button>
								))}
							</div>
						</dialog>
					)}
				</>
			)}
			<VoiceAction message={message} />
			{children}
			<ErrorLine text={save.error} />
		</div>
	);
}
