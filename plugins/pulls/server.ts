import { allow, constant, defineFacet, deny, invalid, until, Workspace } from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime, serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { gh } from "../../vendor/pulls/gh.ts";
import { Task } from "../tasks/contract.ts";
import { Chat, Inspect, Revisions } from "./contract.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Inspect]);
	host.serve(
		Chat,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				ordinary: (_, ctx) =>
					runtime.value.host.root(async (root) => {
						const own = await until((await root.get(Workspace, { workspace: session })).info, () => true, root);
						if (!own.present || !own.parent) return false;
						const parent = await until(
							(await root.get(Workspace, { workspace: own.parent })).info,
							() => true,
							root,
						);
						return parent.present && parent.kind !== Task.name;
					}, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session ? allow({}) : deny("own worker only"),
				),
		},
	);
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
