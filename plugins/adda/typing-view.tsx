import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { PageConnection, useHeld, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { createContext, useCallback, useEffect, useRef, useState } from "react";
import s from "./typing.module.css";
import { Typing, Typists } from "./typing.ts";

// The standalone app is always shown. Coding also keeps hidden tabs mounted.
export const ConversationShown = createContext(true);

// An edit extends the same hold, not a network event per keystroke. A draft
// retained across blur, reconnect or loss of write access never restarts it.
export function useTyping(workspace: WorkspaceId | undefined, root: number) {
	const online = useRegistry(PageConnection) === "connected";
	const [active, set] = useState(false);
	const timer = useRef<number | undefined>(undefined);
	useHeld(Typing, online && workspace && active ? { workspace, root } : undefined, []);
	const stop = useCallback(() => {
		window.clearTimeout(timer.current);
		set(false);
	}, []);
	useEffect(() => {
		if (!workspace || !online) {
			stop();
			return;
		}
		const hidden = () => {
			if (document.hidden) stop();
		};
		document.addEventListener("visibilitychange", hidden);
		window.addEventListener("blur", stop);
		return () => {
			document.removeEventListener("visibilitychange", hidden);
			window.removeEventListener("blur", stop);
			window.clearTimeout(timer.current);
		};
	}, [workspace, online, stop]);
	return (typing: boolean) => {
		if (!typing || !workspace || !online || document.hidden) {
			stop();
			return;
		}
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(stop, 4000);
		set(true);
	};
}
export function TypingLine({ workspace, root }: { workspace: WorkspaceId; root: number }) {
	const online = useRegistry(PageConnection) === "connected";
	const held = useHeld(Typists, { workspace, root }, ["people"]);
	const people = online && held.kind === "ready" ? held.held.data.people : [];
	const [a, b] = people;
	const label = !a
		? ""
		: !b
			? `${a.name} is typing…`
			: people.length === 2
				? `${a.name} and ${b.name} are typing…`
				: `${people.length} people are typing…`;
	return <output className={s.line}>{label}</output>;
}
