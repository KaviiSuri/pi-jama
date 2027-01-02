import { IconButton } from "@earendil-works/elanor-react";
import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	KeepIcon,
	KeepOffIcon,
	PageConnection,
	SheetFrame,
	useAction,
	useHeld,
	useLinks,
	useRegistry,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { app } from "./contract.ts";
import { messageRoute } from "./message-route.ts";
import s from "./pin.module.css";
import { Pins, type Preview, type SetPin } from "./pins.ts";

type Source = {
	revision: number;
	workspace: WorkspaceId;
	ids: Set<number>;
	set: ((args: SetPin, c: Context) => Promise<unknown>) | undefined;
	previews: (args: Record<string, never>, c: Context) => Promise<readonly Preview[]>;
};
const Source = createContext<Source | null>(null);
export function PinScope({
	workspace,
	children,
	revision,
}: {
	revision: number;
	workspace: WorkspaceId | undefined;
	children: ReactNode;
}) {
	const held = useHeld(Pins, workspace ? { workspace } : undefined, ["items"]);
	const online = useRegistry(PageConnection) === "connected";
	const value =
		workspace && online && held.kind === "ready"
			? {
					workspace,
					revision,
					ids: new Set(held.held.data.items.map((p) => p.root)),
					set: held.held.can.write?.set,
					previews: held.held.plain.previews,
				}
			: null;
	return <Source.Provider value={value}>{children}</Source.Provider>;
}
export function PinAction({ root }: { root: number }) {
	const pins = useContext(Source);
	const save = useAction();
	if (!pins) return null;
	const { ids, set } = pins;
	const pinned = ids.has(root);
	if (!set) return pinned ? <span className={s.mark}>Pinned</span> : null;
	const label = pinned ? "Unpin message" : "Pin message";
	return (
		<>
			<IconButton
				density="compact"
				hierarchy="tertiary"
				aria-label={label}
				title={label}
				disabled={save.pending}
				onClick={() => void save.run((c) => set({ root, active: !pinned }, c))}
			>
				{pinned ? <KeepOffIcon /> : <KeepIcon />}
			</IconButton>
			{pinned && <span className={s.mark}>Pinned</span>}
			<ErrorLine text={save.error} />
		</>
	);
}
export function PinsButton() {
	const pins = useContext(Source);
	if (!pins) return null;
	return <Launcher pins={pins} />;
}
function Launcher({ pins }: { pins: Source }) {
	const sheet = useSheet();
	const count = pins.ids.size;
	return (
		<>
			<IconButton
				hierarchy="tertiary"
				aria-label={`Pinned messages (${count})`}
				title={`Pinned messages (${count})`}
				onClick={() => sheet.open("pins")}
			>
				<KeepIcon />
			</IconButton>
			{sheet.isOpen("pins") && (
				<SheetFrame title="Pinned messages" onClose={sheet.close}>
					<div className={s.list}>
						{count ? (
							<List key={[pins.revision, ...pins.ids].join(":")} pins={pins} close={sheet.close} />
						) : (
							<p>No pinned messages yet.</p>
						)}
					</div>
				</SheetFrame>
			)}
		</>
	);
}
function List({ pins, close }: { pins: Source; close: () => void }) {
	const links = useLinks();
	const [rows, show] = useState<readonly Preview[]>();
	const { overlap, error } = useAction();
	const { previews, workspace } = pins;
	useEffect(() => {
		void overlap((c) => previews({}, c)).then((r) => {
			if (r.kind === "done") show(r.value);
		});
	}, [overlap, previews]);
	const target = { kind: "workspace" as const, workspace };
	if (error) return <ErrorLine text={error} />;
	if (!rows) return <output>Loading pins…</output>;
	return rows.map(({ root, name, excerpt }) => {
		if (!pins.ids.has(root)) return null;
		const dest = { kind: "app" as const, app, piece: messageRoute.format({ root, reply: 0 }) };
		return (
			<div key={root} className={s.row}>
				<a
					href={links.href(target, dest)}
					onClick={(e) => {
						if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
						e.preventDefault();
						close();
						links.open(target, dest);
					}}
				>
					<strong>{name}</strong> {excerpt}
				</a>
				{pins.set && <PinAction root={root} />}
			</div>
		);
	});
}
