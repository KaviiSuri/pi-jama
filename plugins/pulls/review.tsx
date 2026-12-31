import { Button } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { type Held, type RequestFormProps, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { FILES_PAGE, Pulls } from "../../vendor/pulls/contract.ts";
import { Files } from "../../vendor/pulls/files.tsx";
import { type PullsReader, useRead } from "../../vendor/pulls/read.ts";
import { pullsIn, urlOf } from "../../vendor/pulls/refs.ts";
import type { PullRevision } from "../board/contract.web.ts";
import { type Inspect, Revisions } from "./contract.ts";
import { guardedPage, sameRevision } from "./revision.ts";

export function InspectForm({
	input,
	status,
	answer,
	pending,
	canAnswer,
}: RequestFormProps<Static<typeof Inspect.input>, Static<typeof Inspect.answer>>) {
	const url = urlOf(input);
	return (
		<div data-inspect={url}>
			<a href={url} target="_blank" rel="noreferrer">
				Open on GitHub ↗
			</a>
			<Changes url={url} />
			{status === "open" && (
				<Button disabled={!canAnswer || pending} hierarchy="secondary" onClick={() => void answer({})}>
					Dismiss
				</Button>
			)}
		</div>
	);
}

type Props = { url: string; expected?: PullRevision | undefined; onStale?: (stale: boolean) => void };
export function Changes(props: Props) {
	const pulls = useHeld(Pulls, {}, []);
	const revisions = useHeld(Revisions, {}, []);
	const [round, setRound] = useState(0);
	const refresh = () => setRound((n) => n + 1);
	return (
		<div style={{ minWidth: 0 }}>
			<Button hierarchy="tertiary" onClick={refresh}>
				Refresh changes
			</Button>
			{pulls.kind === "ready" && revisions.kind === "ready" ? (
				<Snapshot
					key={`${props.url}:${round}`}
					{...props}
					pulls={pulls.held.plain}
					revisions={revisions.held.plain}
				/>
			) : pulls.kind === "loading" || revisions.kind === "loading" ? (
				"Reading GitHub…"
			) : (
				"Diff unavailable. Only the Pi owner can read GitHub here. Check plugin access or open GitHub."
			)}
		</div>
	);
}

const label = ({ head, base, branch }: PullRevision) => `${branch} ${base.slice(0, 9)} … ${head.slice(0, 9)}`;
function Snapshot({
	url,
	expected,
	onStale,
	pulls,
	revisions,
}: Props & { pulls: PullsReader; revisions: Held<typeof Revisions, readonly []>["plain"] }) {
	const { value, error } = useRead(url, async (ctx) => {
		const [ref] = pullsIn(url);
		if (!ref || urlOf(ref) !== url) throw new Error("Unrecognized GitHub PR address.");
		const revision = await revisions.read(ref, ctx);
		const detail = await pulls.detail({ ref }, ctx);
		if (detail.sha !== revision.head) throw new Error("GitHub did not confirm the same head. Refresh changes.");
		return { revision, detail };
	});
	const stale = value && expected && !sameRevision(expected, value.revision);
	useEffect(() => {
		if (stale !== undefined) onStale?.(stale);
	}, [stale, onStale]);
	if (!value)
		return (
			<p>
				{expected && `Offered ${label(expected)}. `}
				{error ? `Diff unavailable. Check GitHub access. ${error}` : "Reading GitHub…"}
			</p>
		);
	const { revision, detail } = value;
	if (stale && expected)
		return (
			<p role="alert">
				PR changed. Offered {label(expected)}, now {label(revision)}. Send back for a fresh review.
			</p>
		);
	const reader: PullsReader = {
		...pulls,
		files: async (args, ctx) => {
			const page = await guardedPage(
				revision,
				() => revisions.read(args.ref, ctx),
				() => pulls.files(args, ctx),
			);
			if (!page.length) throw new Error("GitHub returned no files for this page. Open on GitHub to check the diff.");
			return page;
		},
	};
	return (
		<>
			<p title={`${revision.base} ... ${revision.head}`}>
				{onStale && !expected ? "Live PR, not pinned by this request: " : ""}
				{label(revision)} · {detail.files} {detail.files === 1 ? "file" : "files"}
			</p>
			{detail.files > 3000 && <p>GitHub only provides the first 3,000 files here.</p>}
			{detail.files > 0 && (
				<div style={{ maxHeight: "min(52vh, 34rem)", overflow: "auto" }}>
					<Files
						pulls={reader}
						detail={{ ...detail, files: Math.min(detail.files, 30 * FILES_PAGE) }}
						turn={revision.head}
					/>
				</div>
			)}
		</>
	);
}
