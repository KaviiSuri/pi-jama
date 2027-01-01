import type { RequestId } from "@earendil-works/pi-roam/v1";
import { useLayoutEffect, useRef, useState } from "react";
import "./rail-snooze.module.css";

const empty = "[data-coding-inbox-empty]";
const anchor = `[data-coding-inbox-list], ${empty}`;

// Coding's InboxView only renders tabs when there's history. Both tabs use the
// same list markers, and the outgoing panel can still exist during a switch.
function waitingList(): HTMLElement | null {
	const page = document.querySelector("[data-coding-inbox]");
	if (!page || page.closest("[data-coding-split], [inert]") || page.querySelector("[data-coding-inbox-detail]"))
		return null;
	const waiting = page.querySelector('[role="tablist"] [role="tab"]');
	if (!waiting) return page.querySelector<HTMLElement>(anchor);
	if (waiting.getAttribute("aria-selected") !== "true") return null;
	const panel = document.getElementById(waiting.getAttribute("aria-controls") ?? "");
	return panel && !panel.hidden && page.contains(panel) ? panel.querySelector<HTMLElement>(anchor) : null;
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

/** Keep a single portal just after the native list as Coding replaces its page, tabs or empty state. */
export function useInboxTarget(marks: ReadonlyMap<string, string>) {
	const rail = useRef(marks);
	useLayoutEffect(() => {
		rail.current = marks;
		syncRail(marks);
	}, [marks]);
	const [sources, setSources] = useState<Sources>(new Map());
	const [target, setTarget] = useState<HTMLElement | null>(null);
	useLayoutEffect(() => {
		const host = document.createElement("div");
		host.style.display = "contents";
		host.setAttribute("data-kavii-inbox-target", "");
		let suppressed: HTMLElement | null = null;
		let display = "";
		const suppress = (next: HTMLElement | null) => {
			if (next === suppressed) return;
			if (suppressed) suppressed.style.display = display;
			suppressed = next;
			if (next) {
				display = next.style.display;
				next.style.display = "none";
			}
		};
		let previous: Sources = new Map();
		let attached = false;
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
			const list = owner && owner !== host ? null : waitingList();
			suppress(list?.matches(empty) && host.hasChildNodes() ? list : null);
			if (!list) {
				if (attached) {
					attached = false;
					host.remove();
					setTarget(null);
				}
			} else if (list.nextSibling !== host) {
				list.after(host);
				attached = true;
				setTarget(host);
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
			suppress(null);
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
