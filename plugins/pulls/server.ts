import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { gh } from "../../vendor/pulls/gh.ts";
import { Revisions } from "./contract.ts";

export default defineFacet((host) => {
	host.serve(
		Revisions,
		() => ({
			read: async ({ host, owner, repo, number }, ctx) => {
				const path = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}`;
				const data = (await gh.rest(host, path, ctx.abortSignal)) as {
					head?: { sha: string };
					base?: { sha: string; ref: string };
				};
				if (!data?.head?.sha || !data.base?.sha || !data.base.ref)
					throw invalid("args", "GitHub did not return both revisions.");
				return { head: data.head.sha, base: data.base.sha, branch: data.base.ref };
			},
		}),
		{ admit: admitOwner },
	);
});
