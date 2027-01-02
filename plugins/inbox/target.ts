import type { RequestId } from "@earendil-works/pi-roam/v1";
import { useLayoutEffect, useRef, useState } from "react";
import "./rail-snooze.module.css";

export type Surface = {
	host: HTMLElement;
	list: HTMLElement;
	rows: HTMLElement[];
	tabs: HTMLElement[];
	history: boolean;
};

// Keep the native list and its controls mounted. History, direct links and
// the request sheet continue to be owned by Coding.
function surface(host: HTMLElement): Surface | undefined {
	const page = document.querySelector<HTMLElement>("[data-coding-inbox]");
	if (!page || page.closest("[inert]") || page.querySelector("[data-coding-inbox-detail]")) return;
	const tabs = Array.from(page.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]'));
	const active = tabs.find((tab) => tab.getAttribute("aria-selected") === "true");
	const panel = active ? document.getElementById(active.getAttribute("aria-controls") ?? "") : page;
	if (!panel || panel.hidden || !page.contains(panel)) return;
	const list = panel.querySelector<HTMLElement>("[data-coding-inbox-list],[data-coding-inbox-empty]");
	const head = page.querySelector("[data-things-head]");
	if (!list || !head) return;
	if (head.nextSibling !== host) head.after(host);
	return {
		host,
		list,
		tabs,
		history: !!active && active !== tabs[0],
		rows: Array.from(list.querySelectorAll<HTMLElement>("[data-coding-inbox-item]")),
	};
}
function sameNodes(a: HTMLElement[], b: HTMLElement[]) {
	return a.length === b.length && a.every((n, i) => n === b[i]);
}

// Coding has no requester slot. The same request can be visible in both
// a list and a detail pane (or drawer). Group the markers for one live read.
type Sources = Map<RequestId, { titles: HTMLElement[]; actions?: Element }>;
function requestSources() {
	const sources: Sources = new Map();
	for (const title of document.querySelectorAll<HTMLElement>("[data-coding-inbox-session]")) {
		const data = title.closest<HTMLElement>("[data-coding-inbox-item],[data-coding-inbox-detail]")?.dataset;
		const request = (data?.codingInboxItem ?? data?.codingInboxDetail) as RequestId | undefined;
		if (!request) continue;
		const group = sources.get(request) ?? { titles: [] as HTMLElement[] };
		group.titles.push(title);
		sources.set(request, group);
	}
	// Reply can replace the buttons without changing the requester. Track both.
	for (const detail of document.querySelectorAll<HTMLElement>("[data-coding-inbox-detail]")) {
		const request = detail.dataset.codingInboxDetail as RequestId;
		const actions = detail.querySelector("[data-inbox-actions]") ?? detail.querySelector("time")?.parentElement;
		if (actions) sources.set(request, { titles: sources.get(request)?.titles ?? [], actions });
	}
	return sources;
}

/** Keep a single portal beside the native list as Coding replaces its page, tabs or empty state. */
export function useInboxTarget(marks: ReadonlyMap<string, string>) {
	const rail = useRef(marks);
	useLayoutEffect(() => {
		rail.current = marks;
		syncRail(marks);
	}, [marks]);
	const [sources, setSources] = useState<Sources>(new Map());
	const [target, setTarget] = useState<Surface>();
	useLayoutEffect(() => {
		const host = document.createElement("div");
		host.style.display = "contents";
		host.setAttribute("data-kavii-inbox-target", "");
		let shown: Surface | undefined;
		let previous: Sources = new Map();

		const sync = () => {
			const next = requestSources();
			for (const [request, { titles, actions }] of next) {
				const old = previous.get(request);
				if (
					old &&
					old.actions === actions &&
					old.titles.length === titles.length &&
					titles.every((title, i) => title === old.titles[i])
				)
					next.set(request, old);
			}
			if (previous.size !== next.size || Array.from(next).some(([id, titles]) => previous.get(id) !== titles)) {
				previous = next;
				setSources(next);
			}
			// Two rail mounts can overlap during navigation. Only one owns the slot.
			const owner = document.querySelector("[data-kavii-inbox-target]");
			const found = owner && owner !== host ? undefined : surface(host);
			if (!found) host.remove();
			if (
				found &&
				shown &&
				shown.list === found.list &&
				shown.history === found.history &&
				sameNodes(shown.rows, found.rows) &&
				sameNodes(shown.tabs, found.tabs)
			)
				return;
			if (found !== shown) {
				shown = found;
				setTarget(found);
			}
		};
		const observer = new MutationObserver((records) => {
			sync();
			if (
				records.some(
					(r) =>
						(r.target instanceof Element && r.target.closest("[data-coding-rail]")) ||
						Array.from(r.addedNodes).some(
							(n) =>
								n instanceof Element &&
								(n.matches("[data-coding-row],[data-coding-rail]") || n.querySelector("[data-coding-row]")),
						),
				)
			)
				syncRail(rail.current);
		});
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributeFilter: [
				"aria-selected",
				"aria-controls",
				"hidden",
				"inert",
				"data-coding-split",
				"data-coding-row",
				"data-coding-inbox-session",
				"data-coding-inbox-detail",
				"data-coding-inbox-item",
			],
		});
		sync();
		return () => {
			observer.disconnect();
			syncRail(new Map());

			host.remove();
		};
	}, []);
	return { target, sources };
}

// Session rail rows have no additive mark slot. Only annotate overrides, leaving native states alone.
function syncRail(marks: ReadonlyMap<string, string>) {
	for (const link of document.querySelectorAll<HTMLElement>("a[data-coding-row]")) {
		const mark = marks.get(link.dataset.codingRow ?? "");
		if (mark === link.dataset.inboxMark) continue;
		if (mark) link.dataset.inboxMark = mark;
		else delete link.dataset.inboxMark;
	}
}
