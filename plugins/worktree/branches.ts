import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";

/** Retain full refs: a local branch called origin/main and its remote namesake are different choices. */
export async function branches(env: ExecutionEnv, cwd: string, context: Context) {
	let output = "";
	const read = await env.exec(
		["git", "for-each-ref", "--format=%(refname)%09%(symref)%09%(HEAD)", "refs/heads", "refs/remotes"],
		{
			cwd,
			timeout: 10,
			onOutput: (text, _, { stream }) => {
				if (stream === "stdout") output += text;
			},
		},
		context,
	);
	if (!read.ok) throw new Error(read.error.message);
	if (read.value.exitCode !== 0) throw new Error("Could not list Git branches.");
	const refs: string[] = [];
	let origin = "",
		current = "";
	for (const line of output.split("\n")) {
		const [ref, target, head] = line.split("\t");
		if (!ref) continue;
		if (ref === "refs/remotes/origin/HEAD") origin = target ?? "";
		if (target) continue;
		if (head === "*") current = ref;
		refs.push(ref);
	}
	const names = new Set(refs);
	const first =
		[origin, "refs/remotes/origin/main", "refs/remotes/origin/master", current].find((ref) => names.has(ref)) ??
		"HEAD";
	return [first, ...refs.filter((ref) => ref !== first)];
}

export function slug(text: string) {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 40)
		.replace(/^-|-$/g, "");
}
