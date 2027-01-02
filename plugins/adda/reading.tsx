import { Button } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { createContext, type RefObject, useContext, useEffect, useState } from "react";
import s from "./reading.module.css";
import { type Address, batch, type Notice } from "./unread.ts";

type Source = {
	through: number;
	notices: readonly Notice[];
	following: readonly { root: number }[];
	follow: (args: { root: number; active: boolean }, ctx: Context) => Promise<unknown>;
	seen: (args: { items: Address[] }, ctx: Context) => Promise<unknown>;
};
export const Reading = createContext<Source | null>(null);
export function useReading() {
	return useContext(Reading)!;
}
export function FollowButton({ root }: { root: number }) {
	const { following, follow } = useReading();
	const save = useAction();
	const active = following.some((f) => f.root === root);
	return (
		<>
			<Button
				hierarchy="tertiary"
				aria-pressed={active}
				disabled={save.pending}
				onClick={() => void save.run((ctx) => follow({ root, active: !active }, ctx))}
			>
				{active ? "Unfollow" : "Follow"}
			</Button>
			<ErrorLine text={save.error} />
		</>
	);
}
export function UnreadBar({
	latest,
	jump,
	pending,
}: {
	latest: number;
	jump: (address: Address) => void;
	pending: boolean;
}) {
	const { through, notices } = useReading();
	const notice = notices[0];
	if (!notice && through >= latest) return null;
	return (
		<div className={s.bar}>
			{through < latest && (
				<Button hierarchy="tertiary" disabled={pending} onClick={() => jump({ root: through + 1, reply: 0 })}>
					First unread message
				</Button>
			)}
			{notice && (
				<Button hierarchy="secondary" disabled={pending} onClick={() => jump(notice)}>
					{notice.mention ? "Mention" : "Followed reply"} · {notices.length > batch ? `${batch}+` : notices.length}{" "}
					unread
				</Button>
			)}
		</div>
	);
}
// Only acknowledge rows that actually dwell in the foreground viewport. A
// covered phone feed and a background browser tab can both remain mounted.
export function useReadVisible(feed: RefObject<HTMLElement | null>, content: unknown, paused = false) {
	const { through, notices, seen } = useReading();
	const { overlap, error } = useAction();
	const [retry, setRetry] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: rebind when rows or pending notices change, not when actions re-render.
	useEffect(() => {
		const el = feed.current;
		if (!el || paused) return;
		const pending = new Set(notices.map((n) => `${n.root}:${n.reply}`));
		const visible = new Set<HTMLElement>();
		let timer: number | undefined;
		const read = () => {
			if (document.visibilityState !== "visible" || !document.hasFocus()) return;
			const items: Address[] = [];
			const bounds = el.getBoundingClientRect();
			for (const node of visible) {
				const rect = node.getBoundingClientRect();
				const top = Math.max(rect.top, bounds.top),
					bottom = Math.min(rect.bottom, bounds.bottom);
				if (
					bottom - top < Math.min(rect.height * 0.5, bounds.height * 0.5) ||
					!node.contains(document.elementFromPoint(rect.left + rect.width / 2, (top + bottom) / 2))
				)
					continue;
				items.push({ root: Number(node.dataset.post), reply: Number(node.dataset.reply) });
				observer.unobserve(node);
				visible.delete(node);
			}
			for (let i = 0; i < items.length; i += batch)
				void overlap((ctx) => seen({ items: items.slice(i, i + batch) }, ctx));
		};
		function schedule() {
			window.clearTimeout(timer);
			timer = window.setTimeout(read, 400);
		}
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const node = entry.target as HTMLElement;
					if (entry.isIntersecting) visible.add(node);
					else visible.delete(node);
				}
				schedule();
			},
			{ root: el },
		);
		for (const node of el.querySelectorAll<HTMLElement>("article[data-post]")) {
			const { post, reply } = node.dataset;
			if ((reply === "0" && Number(post) > through) || pending.has(`${post}:${reply}`)) observer.observe(node);
		}
		window.addEventListener("focus", schedule);
		document.addEventListener("visibilitychange", schedule);
		el.addEventListener("scroll", schedule);
		return () => {
			observer.disconnect();
			window.clearTimeout(timer);
			window.removeEventListener("focus", schedule);
			document.removeEventListener("visibilitychange", schedule);
			el.removeEventListener("scroll", schedule);
		};
	}, [feed, content, through, notices, paused, retry]);
	return error ? (
		<Button hierarchy="tertiary" onClick={() => setRetry((n) => n + 1)}>
			Retry read update
		</Button>
	) : null;
}
