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

/** Keep a single portal just after the native list as Coding replaces its page, tabs or empty state. */
export function useInboxTarget(marks: ReadonlyMap<string, string>): HTMLElement | null {
	const rail = useRef(marks);
	useLayoutEffect(() => {
		rail.current = marks;
		syncRail(marks);
	}, [marks]);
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
		let attached = false;
		const sync = () => {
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
			attributeFilter: ["aria-selected", "aria-controls", "hidden", "inert", "data-coding-split", "data-coding-row"],
		});
		sync();
		return () => {
			observer.disconnect();
			syncRail(new Map());
			suppress(null);
			host.remove();
		};
	}, []);
	return target;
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
