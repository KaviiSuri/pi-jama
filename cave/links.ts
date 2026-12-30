export type Edge = { from: string; to: string };
export function resolver(paths: readonly string[]) {
	const exact = new Map<string, string>();
	const short = new Map<string, string>();
	for (const path of paths) {
		const key = path.toLowerCase();
		exact.set(key, path);
		const title = key.split("/").pop()!;
		short.set(title, short.has(title) ? "" : path);
	}
	return (target: string) => {
		const key = target
			.split(/[|#]/)[0]!
			.trim()
			.replace(/^wiki\//i, "")
			.replace(/\.md$/i, "")
			.toLowerCase();
		return exact.get(key) || short.get(key) || undefined;
	};
}
export function links(
	from: string,
	body: string,
	resolve: (name: string) => string | undefined,
) {
	const targets = new Set<string>();
	const prose = body
		.replace(/^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)\s*$/gm, "")
		.replace(/`[^`\n]*`|<!--[^]*?-->/g, "");
	for (const match of prose.matchAll(/(?<!\\)\[\[([^\]\n]+)\]\]/g)) {
		const target = resolve(match[1]!);
		if (target && target !== from) targets.add(target);
	}
	return [...targets].map((to) => ({ from, to }));
}
