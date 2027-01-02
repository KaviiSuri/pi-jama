import { Button, Search, TextArea } from "@earendil-works/elanor-react";
import { type Context, defineFacet, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	Components,
	componentOf,
	ErrorLine,
	SheetFrame,
	useAction,
	useHeld,
	useLinks,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DiscussionOverview, ThreadAction, type ThreadActionProps } from "../adda/contract.web.ts";
import { DiscussionTasks, tasks } from "./contract.ts";
import { SharedBoard } from "./shared-board.tsx";
import s from "./tasks.module.css";

export default defineFacet((_, self) => {
	self.contribute(ThreadAction, ThreadTasks);
	self.contribute(Components, [componentOf(DiscussionOverview, SharedBoard)]);
});
function ThreadTasks(props: ThreadActionProps) {
	const { workspace, root } = props;
	const [open, set] = useState(false);
	const room = useHeld(DiscussionTasks, { workspace }, ["links"]);
	if (room.kind !== "ready") return null;
	const linked = new Set(room.held.data.links.filter((row) => row.root === root).map((row) => row.task));
	return (
		<>
			<Button hierarchy="tertiary" onClick={() => set(true)}>
				Tasks{linked.size ? ` · ${linked.size}` : ""}
			</Button>
			{open && <Actions {...props} linked={linked} link={room.held.plain.link} close={() => set(false)} />}
		</>
	);
}
type ActionsProps = ThreadActionProps & {
	linked: Set<string>;
	close: () => void;
	link: (args: { task: WorkspaceId; root: number }, c: Context) => Promise<unknown>;
};
function Actions({ name, root, linked, reply, link, close }: ActionsProps) {
	const [draft, edit] = useState<string>();
	const [preview, show] = useState<{ text: string; request: string }>();
	const [query, search] = useState("");
	const places = useHeld(RolePlaces, tasks, ["list"]);
	const action = useAction();
	const nav = useLinks();
	const rows = places.kind === "ready" ? places.held.data.list.rows : [];
	const choices = rows.filter(
		(p) =>
			!linked.has(p.workspace) &&
			p.role !== "viewer" &&
			p.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
	);
	return (
		<SheetFrame
			title={draft === undefined ? "Thread tasks" : preview ? "Review summary" : "Write a summary"}
			onClose={() => {
				if (!action.pending) close();
			}}
		>
			<div className={s.body}>
				<p>
					{name} · Thread {root}
				</p>
				{draft !== undefined && reply ? (
					<>
						<p>Everyone who can read this thread will see only the text below. No task or chat link is added.</p>
						{preview ? (
							<>
								<pre>{preview.text}</pre>
								<footer>
									<Button hierarchy="secondary" disabled={action.pending} onClick={() => show(undefined)}>
										Edit
									</Button>
									<Button
										hierarchy="primary"
										disabled={action.pending}
										onClick={async () => {
											const result = await action.run((c) => reply(preview, c));
											if (result.kind === "done") close();
										}}
									>
										Publish reply
									</Button>
								</footer>
							</>
						) : (
							<>
								<TextArea
									aria-label="Summary"
									placeholder="What can you share?"
									rows={6}
									maxLength={4000}
									value={draft}
									onValueChange={edit}
								/>
								<footer>
									<Button hierarchy="secondary" onClick={() => edit(undefined)}>
										Back
									</Button>
									<Button
										hierarchy="primary"
										disabled={!draft.trim()}
										onClick={() => show({ text: draft, request: crypto.randomUUID() })}
									>
										Preview
									</Button>
								</footer>
							</>
						)}
					</>
				) : (
					<>
						{rows
							.filter((p) => linked.has(p.workspace))
							.map((p) => (
								<a
									key={p.workspace}
									href={nav.href(
										{ kind: "workspace", workspace: p.workspace },
										{ kind: "app", app: CodingApp, piece: [] },
									)}
								>
									{p.name}
								</a>
							))}
						{reply && (
							<>
								<Button hierarchy="secondary" onClick={() => edit("")}>
									Write a summary
								</Button>
								<h3>Link a task</h3>
								<p>Only readers of both can see the link. Nothing is posted to the task.</p>
								<Search
									aria-label="Find a task"
									placeholder="Find a task"
									value={query}
									onChange={(e) => search(e.currentTarget.value)}
								/>
								{choices.map((p) => (
									<div key={p.workspace} className={s.row}>
										<span>
											{p.path.at(-2)?.name} / {p.name}
										</span>
										<Button
											hierarchy="secondary"
											disabled={action.pending}
											onClick={() => void action.run((c) => link({ task: p.workspace, root }, c))}
										>
											Link
										</Button>
									</div>
								))}
								{places.kind === "ready" && !choices.length && (
									<p>{query ? "No matching tasks." : "No other tasks you can link."}</p>
								)}
							</>
						)}
						{!reply && !linked.size && <p>No linked tasks available.</p>}
						{places.kind === "failed" && <ErrorLine text={places.error} />}
					</>
				)}
				<ErrorLine text={action.error} />
			</div>
		</SheetFrame>
	);
}
