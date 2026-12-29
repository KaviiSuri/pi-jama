import { useMemo, useState, useRef } from "react";
import {
	forceSimulation,
	forceCenter,
	forceLink,
	forceManyBody,
	forceCollide,
	forceX,
	forceY,
	type SimulationNodeDatum,
} from "d3-force";
import type { Edge } from "./links.ts";
import s from "./write.module.css";
const colors: Record<string, string> = {
	people: "#d69262",
	themes: "#9a89d5",
	ideas: "#55ac99",
	places: "#d9b34f",
	goals: "#c77391",
	digests: "#8ca1c5",
	"Morning Pages": "#6598d7",
	Scratch: "#99b665",
	wiki: "#92989c",
};
function group(id: string) {
	const g = id.split("/")[0]!;
	return Object.hasOwn(colors, g) ? g : "wiki";
}
const title = (name: string) => name.split("/").pop();
type Point = SimulationNodeDatum & { id: string; degree: number };
function layout(paths: readonly string[], edges: readonly Edge[]) {
	const nodes: Point[] = [
		...new Set([...paths, ...edges.map((e) => e.to)]),
	].map((id) => ({ id, degree: 0 }));
	const points = new Map(nodes.map((p) => [p.id, p]));
	const lines = edges.map(({ from, to }) => {
		const source = points.get(from)!,
			target = points.get(to)!;
		source.degree++;
		target.degree++;
		return { source, target };
	});
	forceSimulation(nodes)
		.force(
			"link",
			forceLink<Point, (typeof lines)[number]>(lines)
				.distance(80)
				.strength(0.18),
		)
		.force("charge", forceManyBody().strength(-420))
		.force("avoid", forceCollide(26))
		.force("center", forceCenter(0, 0))
		.force("x", forceX(0).strength(0.06))
		.force("y", forceY(0).strength(0.14))
		.stop()
		.tick(150);
	const size = Math.max(
		1,
		...nodes.map((p) => Math.max(Math.abs(p.x!) / 314, Math.abs(p.y!) / 202)),
	);
	for (const p of nodes) {
		p.x = 360 + p.x! / size;
		p.y = 235 + p.y! / size;
	}
	return { nodes, lines };
}
export function Graph({
	paths,
	edges,
	query,
	visit,
	initial,
}: {
	paths: readonly string[];
	edges: readonly Edge[];
	query: string;
	visit: (name: string) => void;
	initial: string;
}) {
	const { nodes, lines } = useMemo(() => layout(paths, edges), [paths, edges]);
	const [chosen, pick] = useState(initial);
	const [hover, point] = useState("");
	const [category, filter] = useState("");
	const [zoom, scale] = useState(1);
	const [pan, move] = useState([0, 0] as const as readonly [number, number]);
	const drag = useRef<{
		x: number;
		y: number;
		left: number;
		top: number;
	} | null>(null);
	const matches = (id: string) =>
		(!category || category === group(id)) &&
		id.toLowerCase().includes(query.toLowerCase());
	const active = hover || (matches(chosen) ? chosen : "");
	const neighbors = new Set<string>();
	for (const e of edges) {
		if (e.from === active) neighbors.add(e.to);
		if (e.to === active) neighbors.add(e.from);
	}
	const selected = chosen && matches(chosen) ? chosen : "";
	const linked = edges.filter((e) => e.from === selected).map((e) => e.to);
	const back = edges.filter((e) => e.to === selected).map((e) => e.from);
	return (
		<div className={s.graph}>
			<div className={s.legend}>
				{[...new Set(nodes.map((p) => group(p.id)))].map((c) => (
					<button
						key={c}
						aria-pressed={category === c}
						onClick={() => {
							filter(category === c ? "" : c);
							pick("");
						}}
					>
						<i style={{ backgroundColor: colors[c] }} />
						{c}
					</button>
				))}
			</div>
			<div className={s.map}>
				<svg
					aria-label="Wiki links"
					viewBox={`${360 - 360 / zoom + pan[0]} ${235 - 235 / zoom + pan[1]} ${720 / zoom} ${470 / zoom}`}
					onPointerDown={(e) => {
						if (e.target !== e.currentTarget) return;
						e.currentTarget.setPointerCapture(e.pointerId);
						drag.current = {
							x: e.clientX,
							y: e.clientY,
							left: pan[0],
							top: pan[1],
						};
					}}
					onPointerMove={(e) => {
						const d = drag.current;
						if (d) {
							const k = 720 / e.currentTarget.clientWidth / zoom;
							move([
								d.left + (d.x - e.clientX) * k,
								d.top + (d.y - e.clientY) * k,
							]);
						}
					}}
					onLostPointerCapture={() => {
						drag.current = null;
					}}
				>
					{lines.map(({ source: a, target: b }) => (
						<line
							key={a.id + "→" + b.id}
							x1={a.x}
							y1={a.y}
							x2={b.x}
							y2={b.y}
							stroke="currentColor"
							strokeOpacity={
								active
									? active === a.id || active === b.id
										? 0.62
										: 0.035
									: matches(a.id) && matches(b.id)
										? 0.15
										: 0.03
							}
							pointerEvents="none"
						/>
					))}
					{nodes.map((p) => {
						const hot = active === p.id,
							near = neighbors.has(p.id);
						const dim = active ? !hot && !near : !matches(p.id);
						const r = 4 + Math.min(9, Math.sqrt(p.degree) * 1.4);
						return (
							<g
								transform={`translate(${p.x} ${p.y})`}
								key={p.id}
								opacity={dim ? 0.16 : 1}
								role="button"
								tabIndex={0}
								aria-label={p.id}
								aria-pressed={selected === p.id}
								onPointerEnter={(e) => {
									if (e.pointerType === "mouse") point(p.id);
								}}
								onPointerLeave={() => point("")}
								onClick={() => pick(selected === p.id ? "" : p.id)}
								onKeyDown={(e) => {
									if (e.key === "Enter" || e.key === " ") {
										e.preventDefault();
										pick(p.id);
									}
								}}
							>
								<title>{p.id}</title>
								<circle r={16} fill="transparent" />
								<circle
									r={r}
									fill={colors[group(p.id)]}
									stroke={hot ? "currentColor" : "none"}
									strokeWidth={2}
								/>
								{!dim &&
									(hot ||
										near ||
										query ||
										category ||
										p.degree >= 5 ||
										zoom > 1.3 ||
										nodes.length < 18) && (
										<text
											y={r + 13}
											textAnchor="middle"
											fill="currentColor"
											fontSize={hot ? 14 : 11}
										>
											{title(p.id)?.slice(0, 24)}
										</text>
									)}
							</g>
						);
					})}
				</svg>
				<div className={s.zoom}>
					<button
						aria-label="Zoom out"
						onClick={() => scale(Math.max(0.7, zoom / 1.4))}
					>
						−
					</button>
					<button
						onClick={() => {
							scale(1);
							move([0, 0]);
							pick("");
							filter("");
						}}
					>
						Reset
					</button>
					<button
						aria-label="Zoom in"
						onClick={() => scale(Math.min(4, zoom * 1.4))}
					>
						+
					</button>
				</div>
			</div>
			{selected ? (
				<>
					<nav>
						<strong>{selected}</strong>
						<button onClick={() => visit(selected)}>Open page →</button>
					</nav>
					{[
						["Backlinks", back],
						["Links", linked],
					].map(([label, items]) => (
						<div className={s.legend} key={String(label)}>
							<small>
								{String(label)} · {items!.length}
							</small>
							{(items as string[]).map((x) => (
								<button key={x} onClick={() => visit(x)}>
									{title(x)}
								</button>
							))}
						</div>
					))}
				</>
			) : (
				<small>
					{nodes.length} notes · {edges.length} links · Select a dot to explore
					its connections.
				</small>
			)}
			{(query || category) && (
				<div className={s.library}>
					{nodes
						.filter((p) => matches(p.id))
						.map((p) => (
							<button key={p.id} onClick={() => pick(p.id)}>
								{title(p.id)}
							</button>
						))}
				</div>
			)}
		</div>
	);
}
