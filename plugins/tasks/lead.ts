// A project's lead: a chat like any other, but for what it is told in every request, the board as it is just then.
import {
	type FacetHost,
	type PiRoamPrincipal,
	type SessionId,
	type Static,
	sessionOf,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { admitPresent } from "../../lib/option-server.ts";
import { boardIn } from "./boards.ts";
import { type LISTED, ProjectLead } from "./contract.ts";
import { TaskStore } from "./store.ts";

export function leadBrief(tasks: Static<typeof LISTED>["tasks"]): string {
	return `<project-lead>
You are the lead of this board. You look after it, not its work: add and shape tasks, tidy them, say where two are the same or get in each other's way, and suggest what is next. Use the \`kavii__tasks__tools__*\` tools. Read code where that helps you shape a task, but change none, and do no task's work.
- An idea is a task with only a \`name\`. It is shaped once its spec is written and clear.
- Ask before you start, merge or close a task, or join two into one: name them, and wait for the person's yes. Being told to do exactly that is a yes.
- You act when the person talks to you, never on your own.

The board now. It was read for this very request, so go by it and not by what was said earlier. \`column\` is where a task stands: backlog, shaped, running, needs (waits for the person), done.
${JSON.stringify(tasks)}
</project-lead>`;
}

export function serveProjectLead(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		ProjectLead,
		({ project }, principal, _admitted, self) => {
			const things = self.get(Things, {});
			const store = self.get(TaskStore, {});
			const runtime = self.registry(ServerRuntime);
			const known = self.liveQuery(store.leads.of, { project }, { first: 1 });
			return {
				chat: self.derive([known], ([now]) => now.rows[0]?.session ?? null),
				board: (_args, ctx) =>
					runtime.value.host.root(async (root) => ({ board: await boardIn(project, root) }), ctx),
				open: (_args, ctx) =>
					runtime.value.host.root(async (root): Promise<{ session: SessionId }> => {
						const known = await store.lead({ project }, root);
						const [state] = known === null ? [] : await things.archivedOf({ workspaces: [known] }, root);
						if (known !== null && state !== undefined && !state.archived) return { session: known };
						const person = principal.kind === "person" ? principal.person : await things.owner({}, root);
						const { workspace } = await makeWorkspace(
							things,
							SessionWorkspace,
							{
								workspace: project,
								name: "Project lead",
								input: { nameFromFirstMessage: false },
								by: { kind: "person", person },
							},
							root,
						);
						const session = sessionOf(workspace);
						await store.setLead({ project, session }, root);
						return { session };
					}, ctx),
			};
		},
		{ admit: ({ project }, principal, self) => admitPresent(project, principal, self) },
	);
}
