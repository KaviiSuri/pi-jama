// What a menu or a button asks for and can't do itself, as it holds nothing: a chat turned into a task, a place's board.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useLinks } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { ProjectLead, SessionTasks } from "./contract.ts";

type Asked = { readonly session: SessionId; readonly name: string } | { readonly project: WorkspaceId };
let asked: Asked | undefined;
const told = new Set<() => void>();
export function askFor(what: Asked | undefined): void {
	asked = what;
	for (const tell of told) tell();
}
const follow = (tell: () => void) => {
	told.add(tell);
	return () => void told.delete(tell);
};

/** Mounted for the page's life. */
export function Asks() {
	const now = useSyncExternalStore(follow, () => asked);
	if (now === undefined) return null;
	const done = () => askFor(undefined);
	if ("project" in now) return <OpenBoard key={now.project} onDone={done} project={now.project} />;
	return <Become key={now.session} {...now} onDone={done} />;
}

function Become({ session, name, onDone }: { session: SessionId; name: string; onDone: () => void }) {
	const hold = useHeld(SessionTasks, { session }, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const links = useLinks();
	const begun = useRef(false);
	useEffect(() => {
		if (held === undefined || begun.current) return;
		begun.current = true;
		void action
			.run((ctx) => held.plain.become({ name }, ctx))
			.then((result) => {
				onDone();
				if (result.kind === "done") links.open({ kind: "workspace", workspace: result.value.task });
			});
	}, [held, action, links, name, onDone]);
	return null;
}

function OpenBoard({ project, onDone }: { project: WorkspaceId; onDone: () => void }) {
	const hold = useHeld(ProjectLead, { project }, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const links = useLinks();
	const begun = useRef(false);
	useEffect(() => {
		if (held === undefined || begun.current) return;
		begun.current = true;
		void action
			.run((ctx) => held.plain.board({}, ctx))
			.then((result) => {
				onDone();
				if (result.kind === "done") links.open({ kind: "thing", workspace: project, thing: result.value.board });
			});
	}, [held, action, links, project, onDone]);
	return null;
}
