// The option in the row below the start composer's field, in a project or where else it is offered. It is off again once its composer goes.
import { Button } from "@earendil-works/elanor-react";
import type { FacetSelf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { pageHold, useAction, useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useSyncExternalStore } from "react";
import styles from "./option.module.css";
import type { StartOption } from "./option.ts";

export function addStartOption(
	self: FacetSelf,
	part: `${string}.${string}`,
	option: StartOption,
	useWords: () => { readonly label: string; readonly hint: string },
	/** The kinds of place it is offered in. */
	offered: (kind: string) => boolean = (kind) => kind === Project.name,
): void {
	let chosen: { readonly place: WorkspaceId; readonly on: boolean } | undefined;
	const told = new Set<() => void>();
	const choose = (next: typeof chosen) => {
		chosen = next;
		for (const tell of told) tell();
	};
	const follow = (tell: () => void) => {
		told.add(tell);
		return () => void told.delete(tell);
	};
	const useChosen = () => useSyncExternalStore(follow, () => chosen);

	/** Says the choice to the server, for the page's life: it is taken back when its composer is gone already. */
	function Teller() {
		const now = useChosen();
		return now === undefined ? null : <Tell key={now.place} {...now} />;
	}
	function Tell({ place, on }: { place: WorkspaceId; on: boolean }) {
		const hold = useHeld(option, { place }, []);
		const held = hold.kind === "ready" ? hold.held : undefined;
		const { overlap } = useAction(held);
		const run = useRef(overlap);
		run.current = overlap;
		const plain = held?.plain;
		useEffect(() => {
			if (plain !== undefined) void run.current((ctx) => plain.choose({ on }, ctx));
		}, [plain, on]);
		return null;
	}

	function Option({ where, focus }: ComposerButtonProps) {
		const place = useWorkspace(where.session === undefined ? where.workspace : undefined, ["info"]);
		if (where.session !== undefined || place.kind !== "ready" || !offered(place.held.data.info.kind)) return null;
		return <Toggle focus={focus} key={where.workspace} place={where.workspace} />;
	}
	function Toggle({ place, focus }: { place: WorkspaceId; focus: () => void }) {
		const { label, hint } = useWords();
		const now = useChosen();
		const on = now?.place === place && now.on;
		useEffect(
			() => () => {
				if (chosen?.place === place) choose({ place, on: false });
			},
			[place],
		);
		return (
			<Button
				aria-pressed={on}
				className={styles.option}
				data-option={part}
				hierarchy="tertiary"
				onClick={() => {
					choose({ place, on: !on });
					focus();
				}}
				title={hint}
			>
				{label}
			</Button>
		);
	}

	composerPart(self, { slot: "footer", part: part as never, component: Option });
	pageHold(self, Teller);
}
