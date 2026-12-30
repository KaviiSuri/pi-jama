import { useLayoutEffect, useRef, type ReactNode } from "react";
import { schema, defaultMarkdownParser as parser } from "prosemirror-markdown";
import type { Node } from "prosemirror-model";
import { EditorState, Compartment, type Range } from "@codemirror/state";
import {
	EditorView,
	Decoration,
	keymap,
	placeholder,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import s from "./write.module.css";
const m = schema.marks;
// Visual decorations only. Never parse and reserialize the author's draft.
function paint(view: EditorView) {
	const { state } = view;
	const { doc, selection } = state;
	const ranges: Range<Decoration>[] = [];
	const start = doc.lineAt(selection.main.from).from,
		end = doc.lineAt(selection.main.to).to;
	const styles: Record<string, string> = {
		StrongEmphasis: "font-weight:bold",
		Emphasis: "font-style:italic",
		InlineCode:
			"font: .9em ui-monospace,monospace;background:color-mix(in srgb,currentColor 8%,transparent)",
		Link: "text-decoration:underline",
		Strikethrough: "text-decoration:line-through",
	};
	syntaxTree(state).iterate({
		from: view.viewport.from,
		to: view.viewport.to,
		enter({ name, from, to, node }) {
			if (to <= from) return;
			const mark = (style: string) =>
				ranges.push(Decoration.mark({ attributes: { style } }).range(from, to));
			const active = view.hasFocus && to >= start && from <= end;
			if (name.startsWith("ATXHeading"))
				mark(
					`font-size:${name === "ATXHeading1" ? 1.5 : 1.23}em;font-weight:600;letter-spacing:-.025em`,
				);
			else if (name === "Blockquote") mark("font-style:italic;opacity:.85");
			else if (Object.hasOwn(styles, name)) mark(styles[name]!);
			else if (
				name === "HeaderMark" ||
				name === "EmphasisMark" ||
				name === "CodeMark" ||
				name === "StrikethroughMark" ||
				((name === "LinkMark" || name === "URL") &&
					node.parent?.name === "Link" &&
					node.parent.getChild("URL") !== null)
			) {
				const parent = node.parent;
				if (
					active ||
					(view.hasFocus && parent && parent.from <= end && parent.to >= start)
				)
					mark("opacity:.42");
				else if (doc.lineAt(from).number === doc.lineAt(to).number)
					ranges.push(
						Decoration.replace({}).range(
							from,
							name === "HeaderMark" && doc.sliceString(to, to + 1) === " "
								? to + 1
								: to,
						),
					);
			}
		},
	});
	return Decoration.set(ranges, true);
}
const live = ViewPlugin.fromClass(
	class {
		decorations;
		constructor(view: EditorView) {
			this.decorations = paint(view);
		}
		update(u: ViewUpdate) {
			if (
				u.docChanged ||
				u.selectionSet ||
				u.focusChanged ||
				u.viewportChanged ||
				syntaxTree(u.startState) !== syntaxTree(u.state)
			)
				this.decorations = paint(u.view);
		}
	},
	{ decorations: (v) => v.decorations },
);
const style = EditorView.theme({
	"&": { fontSize: "inherit", backgroundColor: "transparent" },
	"&.cm-focused": { outline: "none" },
	".cm-scroller": {
		fontFamily: "inherit",
		lineHeight: "1.72",
		overflow: "visible",
	},
	".cm-content": {
		padding: "0",
		caretColor: "currentColor",
		minHeight: "inherit",
	},
	".cm-line": { padding: "0" },
	".cm-placeholder": { color: "inherit", opacity: ".42" },
});
export function Editor(props: {
	initial: string;
	label: string;
	disabled: boolean;
	change: (text: string) => void;
	save: () => void;
}) {
	const ref = useRef<HTMLDivElement>(null),
		view = useRef<EditorView | null>(null),
		latest = useRef(props);
	const editable = useRef(new Compartment());
	useLayoutEffect(() => {
		latest.current = props;
	});
	useLayoutEffect(() => {
		const v = new EditorView({
			parent: ref.current!,
			doc: latest.current.initial,
			extensions: [
				style,
				history(),
				markdown(),
				live,
				EditorView.lineWrapping,
				EditorView.contentAttributes.of({
					"aria-label": latest.current.label,
					spellcheck: "true",
				}),
				placeholder(
					latest.current.label === "Scratch"
						? "Capture a thought…"
						: "Start writing…",
				),
				editable.current.of(EditorState.readOnly.of(false)),
				keymap.of([
					{
						key: "Mod-Enter",
						run() {
							latest.current.save();
							return true;
						},
					},
					...historyKeymap,
					...defaultKeymap,
				]),
				EditorView.updateListener.of((update) => {
					if (update.docChanged)
						latest.current.change(update.state.doc.toString());
				}),
			],
		});
		view.current = v;
		return () => {
			view.current = null;
			v.destroy();
		};
	}, []);
	useLayoutEffect(() => {
		view.current?.dispatch({
			effects: editable.current.reconfigure(
				EditorState.readOnly.of(props.disabled),
			),
		});
	}, [props.disabled]);
	return <div className={s.editor} ref={ref} />;
}
// Render a small allowlist, not HTML; external media never loads.
export function Reading({
	text,
	link,
}: {
	text: string;
	link?: (name: string, label: string) => void;
}) {
	const doc = parser.parse(
		text.replace(/^---\r?\n[\s\S]*?\n---(?:\r?\n|$)/, ""),
	);
	function render(node: Node, index: number): ReactNode {
		const parts: ReactNode[] = [];
		node.forEach((child, _offset, i) => parts.push(render(child, i)));
		if (node.isText) {
			let value: ReactNode = (node.text ?? "")
				.split(/(\[\[[^\]\n]+\]\])/g)
				.map((part, i) => {
					if (!link || !part.startsWith("[[")) return part;
					const [name = "", label] = part.slice(2, -2).split("|");
					return (
						<button key={i} onClick={() => link(name, label || name)}>
							{label || name}
						</button>
					);
				});
			for (const mark of node.marks) {
				if (mark.type === m.strong) value = <strong>{value}</strong>;
				if (mark.type === m.em) value = <em>{value}</em>;
				if (mark.type === m.code) value = <code>{value}</code>;
				if (mark.type === m.link)
					value = <span title={mark.attrs.href}>{value}</span>;
			}
			return <span key={index}>{value}</span>;
		}
		switch (node.type.name) {
			case "doc":
				return <article>{parts}</article>;
			case "heading":
				return <h2 key={index}>{parts}</h2>;
			case "bullet_list":
				return <ul key={index}>{parts}</ul>;
			case "ordered_list":
				return <ol key={index}>{parts}</ol>;
			case "list_item":
				return <li key={index}>{parts}</li>;
			case "blockquote":
				return <blockquote key={index}>{parts}</blockquote>;
			case "hard_break":
				return <br key={index} />;
			case "horizontal_rule":
				return <hr key={index} />;
			case "code_block":
				return <pre key={index}>{node.textContent}</pre>;
			case "image":
				return <span key={index}>{node.attrs.alt}</span>;
			default:
				return <p key={index}>{parts}</p>;
		}
	}
	return render(doc, 0);
}
