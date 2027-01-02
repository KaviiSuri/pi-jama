import { Button } from "@earendil-works/elanor-react";
import type { ViewId } from "@earendil-works/pi-roam/v1";
import {
	CodeIcon,
	DraftIcon,
	DrawIcon,
	HostedView,
	LinkBase,
	locatedThing,
	PageConnection,
	SheetFrame,
	useLinks,
	useLocate,
	useRegistry,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./document.module.css";
import { boardView, documentLinks, preview, type Reference, widgetView } from "./document-link.ts";

export function DocumentLinks({ text }: { text: string }) {
	const base = useRegistry(LinkBase) ?? null;
	const links = documentLinks(text, location.origin, base);
	if (!links.size) return null;
	return (
		<div className={s.links}>
			{Array.from(links, ([key, target]) => (
				<DocumentLink key={key} target={target} />
			))}
		</div>
	);
}
function DocumentLink({ target }: { target: Reference }) {
	const online = useRegistry(PageConnection) === "connected";
	const located = useLocate(target);
	// The reader's live Locate is the only title source. Dropping this gate
	// unmounts the native view and its text, including while the sheet is open.
	const item = online ? preview(locatedThing(located), target) : undefined;
	if (located.kind === "loading") return null;
	if (!item) return <small>Pi link unavailable</small>;
	return <OpenLink key={item.view} target={target} {...item} />;
}
function OpenLink({ target, name, view }: { target: Reference; name: string; view: ViewId }) {
	const sheet = useSheet();
	const [piece, setPiece] = useState<readonly string[]>([]);
	const widget = view === widgetView;
	const Icon = widget ? CodeIcon : view === boardView ? DrawIcon : DraftIcon;
	const label = widget ? "Review widget" : view === boardView ? "Open canvas" : "Open";
	return (
		<>
			<Button hierarchy="secondary" iconStart={<Icon />} onClick={() => sheet.open("preview")}>
				{label} {name}
			</Button>
			{sheet.isOpen("preview") && (
				<SheetFrame title={name} onClose={sheet.close}>
					{widget ? (
						<WidgetWarning target={target} close={sheet.close} />
					) : (
						<div className={s.frame}>
							<HostedView target={target} view={view} piece={piece} onPiece={setPiece} />
						</div>
					)}
				</SheetFrame>
			)}
		</>
	);
}
// Pi's widget view runs scripts and allows external resources. Never mount
// that view in Adda, even when the author is also the reader.
function WidgetWarning({ target, close }: { target: Reference; close: () => void }) {
	const links = useLinks();
	return (
		<div className={s.review}>
			<p>
				Opening this widget leaves Adda. Its scripts can load external resources, show your presence and change
				shared data. Only open widgets you trust.
			</p>
			<div className={s.actions}>
				<Button hierarchy="secondary" onClick={close}>
					Cancel
				</Button>
				<Button
					onClick={(e) => {
						if (!e.isTrusted) return;
						close();
						links.open(target, { kind: "view", view: widgetView });
					}}
				>
					Open widget in Pi
				</Button>
			</div>
		</div>
	);
}
