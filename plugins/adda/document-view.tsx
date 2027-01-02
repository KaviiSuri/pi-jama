import { Button } from "@earendil-works/elanor-react";
import {
	DraftIcon,
	HostedView,
	LinkBase,
	locatedThing,
	PageConnection,
	SheetFrame,
	useLocate,
	useRegistry,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./document.module.css";
import { documentLinks, documentView, type Reference, readableDocument } from "./document-link.ts";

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
	const sheet = useSheet();
	const online = useRegistry(PageConnection) === "connected";
	const located = useLocate(target);
	const [piece, setPiece] = useState<readonly string[]>([]);
	// The reader's live Locate is the only title source. Dropping this gate
	// unmounts the native view and its text, including while the sheet is open.
	const name = online ? readableDocument(locatedThing(located), target) : undefined;
	if (name === undefined) return <small>Pi link unavailable</small>;
	return (
		<>
			<Button hierarchy="secondary" iconStart={<DraftIcon />} onClick={() => sheet.open("document")}>
				Open {name}
			</Button>
			{sheet.isOpen("document") && (
				<SheetFrame title={name} onClose={sheet.close}>
					<div className={s.frame}>
						<HostedView target={target} view={documentView} piece={piece} onPiece={setPiece} />
					</div>
				</SheetFrame>
			)}
		</>
	);
}
