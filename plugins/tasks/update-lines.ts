import { useEffect } from "react";
import styles from "./update-lines.module.css";
import { type Batch, batchOf, describe, runs } from "./updates.ts";

const list = "[data-transcript-scroller] > [data-selectable]";
const plugin = '[data-transcript-user="plugin"]';
// Entries are immutable. Reuse the parsed payload while its paragraph stays mounted.
const parsed = new WeakMap<Element, { text: string; batch: Batch }>();
function read(row: Element) {
	const message = row.querySelector(`:scope > ${plugin}`);
	if (message?.querySelector('[data-transcript-sender="plugin"]')?.textContent !== "Task updates") return;
	const paragraphs = message.querySelectorAll("p");
	if (paragraphs.length !== 1) return;
	const paragraph = paragraphs[0]!;
	const cached = parsed.get(paragraph);
	const text = paragraph.textContent ?? "";
	if (cached?.text === text) return cached.batch;
	const batch = batchOf(text);
	if (batch) parsed.set(paragraph, { text, batch });
	return batch;
}

function contents(group: Batch[]) {
	const list = document.createElement("ol");
	list.tabIndex = 0;
	list.setAttribute("aria-label", "Task update details");
	for (const { name, task, events } of group)
		for (const event of events) {
			const { ticket, lines } = describe(event);
			const item = document.createElement("li");
			const link = document.createElement("a");
			link.href = `/at/w/${task}?app=pi.coding.app`;
			link.textContent = name || "Open task";
			item.append(link, ticket ? ` · ${ticket}` : "");
			for (const line of lines) {
				const p = document.createElement("p");
				p.textContent = line;
				item.append(p);
			}
			list.append(item);
		}
	return list;
}

function disclosure(group: Batch[], details = document.createElement("details")) {
	details.className = styles.updates;
	const summary = details.querySelector("summary") ?? document.createElement("summary");
	const count = group.reduce((n, b) => n + b.events.length, 0);
	const first = group[0]!;
	const subject = group.every((b) => b.task === first.task) ? first.name : "Multiple tasks";
	summary.textContent = `${count} task ${count === 1 ? "update" : "updates"} · ${subject}`;
	if (!summary.parentElement) details.append(summary);
	summary.nextSibling?.remove();
	if (details.open) details.append(contents(group));
	details.ontoggle = () => {
		if (details.open && !summary.nextSibling) details.append(contents(group));
	};
	return details;
}

// Pi 1.12 renders harness inputs itself (including history); entryRenderer only owns a
// custom entry's body, never adjacent rows. Keep Pi's original nodes and keys intact.
// No React state, no resize callbacks. Ignore mutations inside our own disclosures.
function mount() {
	const drawn = new Map<Element, { group: Batch[]; details?: HTMLDetailsElement }>();
	function clear(row: Element) {
		drawn.get(row)?.details?.remove();
		row.removeAttribute("data-task-line");
		drawn.delete(row);
	}
	function sync() {
		const seen = new Set<Element>();
		for (const column of document.querySelectorAll(list)) {
			const groups = runs(column.children, read);
			for (const [row, group] of groups) {
				seen.add(row);
				const old = drawn.get(row);
				if (old && old.group.length === group.length && group.every((batch, i) => old.group[i] === batch)) continue;
				const details = group.length ? disclosure(group, old?.details) : undefined;
				if (!details) old?.details?.remove();
				else if (!details.parentElement) row.append(details);
				row.setAttribute("data-task-line", details ? "first" : "more");
				drawn.set(row, { group, details });
			}
		}
		for (const row of drawn.keys()) if (!seen.has(row)) clear(row);
	}
	const observer = new MutationObserver((records) => {
		if (
			records.some(
				({ target, addedNodes, removedNodes }) =>
					(target instanceof Element
						? target.matches(list) || target.closest(plugin)
						: target.parentElement?.closest(plugin)) ||
					[...addedNodes, ...removedNodes].some(
						(n) => n instanceof Element && (n.matches(plugin) || n.querySelector(plugin)),
					),
			)
		)
			sync();
	});
	observer.observe(document.body, { childList: true, subtree: true, characterData: true });
	sync();
	return () => {
		observer.disconnect();
		for (const row of drawn.keys()) clear(row);
	};
}
export function UpdateLines() {
	useEffect(mount, []);
	return null;
}
