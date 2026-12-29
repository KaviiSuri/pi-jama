// Tasks as a session's agents and people work with them: as an issue tracker of the project. A chat that writes its spec
// down becomes the task, once; nothing here starts an agent but `start`.
import {
	epochNow,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { admitPresent, type Root } from "../../lib/option-server.ts";
import { type Card, SHAPED } from "../board/contract.ts";
import { SessionTasks, Task } from "./contract.ts";
import { checklistOwner, isStarted } from "./facts.ts";
import { leadBrief } from "./lead.ts";
import { messages } from "./messages.ts";
import { TaskStore } from "./store.ts";
import {
	begin,
	CLAIMED,
	cardLink,
	infoOf,
	isOpen,
	listOf,
	open,
	type Saved,
	setAfter,
	taskLink,
	taskOf,
	tasksIn,
	untouched,
} from "./work.ts";

const no = (why: string) => new Error(why);

const NEXT =
	"Written down, not started. Once the person says to start (or already did), call `start` before you touch any code: it gives you a worktree.";
const NEXT_APART = "Written down, not started. Once the person says to start it, call `start` with its name as `task`.";

export function serveSessionTasks(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		SessionTasks,
		({ session }, principal, _admitted, self) => {
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const store = self.get(TaskStore, {});
			const by = principal.kind === "person" ? principal.name || "You" : "agent";
			const asServer = <T>(fn: (root: Root) => Promise<T>, ctx: Root) => runtime.value.host.root(fn, ctx);

			/** The session's project, and the task it is in. */
			const where = async (root: Root) => {
				const own = await infoOf(session, root);
				if (own.parent === null)
					throw invalid("args", "tasks: no place", { message: messages.message("errorGone") });
				const above = await infoOf(own.parent, root);
				return above.kind === Task.name && above.parent !== null
					? { place: above.parent, task: own.parent }
					: { place: own.parent, task: undefined };
			};
			const isLead = async (place: WorkspaceId, root: Root) =>
				(await store.lead({ project: place }, root)) === session;
			/** Other tasks by name or id. */
			const findAll = async (refs: readonly string[], root: Root) => {
				const found: WorkspaceId[] = [];
				for (const ref of refs) found.push(await find(ref, root));
				return found;
			};
			/** A task of this project by its id or name; left out: the session's own. */
			const find = async (ref: string | undefined, root: Root): Promise<WorkspaceId> => {
				const at = await where(root);
				if (ref === undefined) {
					if (at.task === undefined)
						throw no("This chat is in no task: name one, or `save` its spec to make it one.");
					return at.task;
				}
				const all = await tasksIn(at.place, root);
				const same = all.filter(
					(each) => each.task === ref || each.name.toLowerCase() === ref.trim().toLowerCase(),
				);
				if (same.length === 1) return same[0]!.task;
				throw no(
					same.length > 1
						? `Several tasks are called “${ref}”: use an id.`
						: `No task “${ref}” here. There are: ${all.map((each) => each.name).join(", ") || "none"}.`,
				);
			};
			const cardOf = (cards: readonly Card[], number: number): Card =>
				cards.find((card) => card.number === number) ??
				(() => {
					throw no(`No subtask ${number} in that task.`);
				})();
			const maker = async (root: Root) => ({
				kind: "person" as const,
				person: principal.kind === "person" ? principal.person : await things.owner({}, root),
			});
			const become = async (name: string, input: Saved, root: Root) => {
				const { place, task: already } = await where(root);
				if (already !== undefined)
					throw invalid("args", "tasks: in a task", { message: messages.message("errorInTask") });
				return taskOf(session, place, name, input, await maker(root), root);
			};

			const newTask = async (place: WorkspaceId, name: string, input: Saved, root: Root) => {
				const asked = { workspace: place, name, input, by: await maker(root) };
				return (await makeWorkspace(things, Task, asked, root)).workspace;
			};

			return {
				become: ({ name }, ctx) => asServer(async (root) => ({ task: await become(name, {}, root) }), ctx),
				save: ({ name, spec, labels, shaped = spec === undefined ? undefined : true, waitsFor, separate }, ctx) =>
					asServer(async (root) => {
						const { place, task: mine } = await where(root);
						const input = {
							...(spec === undefined ? {} : { spec }),
							...(labels === undefined ? {} : { labels }),
							...(shaped === undefined ? {} : { shaped }),
						};
						const after = waitsFor === undefined ? undefined : await findAll(waitsFor, root);
						const apart = separate === true || (await isLead(place, root));
						if (!apart && mine !== undefined) {
							const { now, settings } = await open(mine, root);
							if (now.cards.some((card) => card.session === session && isOpen(card)) && now.cards.length > 1)
								throw no(
									"This chat works on one subtask of a task: use `edit`, or `separate: true` for a task of its own.",
								);
							if (spec !== undefined) await settings.setGoal({ goal: spec }, root);
							await store.track(
								{
									task: mine,
									...(labels === undefined ? {} : { labels }),
									...(shaped === undefined ? {} : { shaped }),
								},
								root,
							);
							if (after !== undefined) await setAfter(mine, after, root);
							if (name !== undefined)
								await withTicks(await root.get(Workspace, { workspace: mine }), "rename")?.setName(
									{ name },
									root,
								);
							return { task: mine, link: taskLink(mine), next: isStarted(now) ? "" : NEXT };
						}
						if (name === undefined) throw no("A new task needs a `name`.");
						const task = apart ? await newTask(place, name, input, root) : await become(name, input, root);
						if (after !== undefined) await setAfter(task, after, root);
						return { task, link: taskLink(task), next: apart ? NEXT_APART : NEXT };
					}, ctx),
				add: ({ task: ref, name, subtasks }, ctx) =>
					asServer(async (root) => {
						const at = await where(root);
						if (ref === undefined && at.task === undefined && name === undefined)
							throw no("This chat is in no task yet: say its `name` to make it one, or name a `task`.");
						const input = { shaped: true };
						const task =
							ref !== undefined || at.task !== undefined
								? await find(ref, root)
								: (await isLead(at.place, root))
									? await newTask(at.place, name!, input, root)
									: await become(name!, input, root);
						const { write, read, now } = await open(task, root);
						const ids = await write.create(
							{
								cards: subtasks.map(({ title, body, labels, blockedBy = [], after = [], shaped = true }) => ({
									shaped,
									title,
									description: body,
									...(labels === undefined ? {} : { labels }),
									blockedBy: [
										...blockedBy.map((number) => cardOf(now.cards, number).id),
										...after.map((number) => `#${number}`),
									],
									// Written down, not started.
									begin: "backlog" as const,
								})),
							},
							root,
						);
						const cards = await until(
							read.cards,
							(all) => ids.every((id) => all.some((card) => card.id === id)),
							root,
						);
						return {
							task,
							link: taskLink(task),
							next: isStarted(now)
								? ""
								: task === at.task || (at.task === undefined && ref === undefined)
									? NEXT
									: NEXT_APART,
							numbers: ids.map((id) => cards.find((card) => card.id === id)!.number),
						};
					}, ctx),
				list: ({ label, closed = false }, ctx) =>
					asServer(async (root) => ({ tasks: await listOf((await where(root)).place, label, closed, root) }), ctx),
				brief: (_args, ctx) =>
					asServer(async (root) => {
						const { place, task } = await where(root);
						if (task !== undefined || !(await isLead(place, root))) return { text: "" };
						return { text: leadBrief(await listOf(place, undefined, true, root)) };
					}, ctx),
				read: ({ task: ref, subtask }, ctx) =>
					asServer(async (root) => {
						const task = await find(ref, root);
						const { read, now, info } = await open(task, root);
						if (subtask === undefined) {
							const { labels, closed, comments } = await store.tracked({ task }, root);
							const { name } = await infoOf(task, root);
							return { name, body: info.goal, labels, closed, comments, link: taskLink(task) };
						}
						const card = cardOf(now.cards, subtask);
						const { description, entries } = await read.card({ card: card.id }, root);
						return {
							name: card.title,
							body: description,
							labels: card.labels.filter((each) => each !== CLAIMED),
							closed: !isOpen(card),
							comments: entries
								.filter((each) => each.kind !== "event")
								.map((each) => ({
									by: each.author.kind === "person" ? each.author.name : "agent",
									at: each.at,
									text: each.text,
								})),
							link: cardLink(task, card.id),
						};
					}, ctx),
				edit: ({ task: ref, subtask, name, body, labels, blockedBy, waitsFor, shaped }, ctx) =>
					asServer(async (root) => {
						const task = await find(ref, root);
						const { write, settings, now, info } = await open(task, root);
						if (subtask === undefined) {
							if (blockedBy !== undefined)
								throw no("`blockedBy` is of subtasks. A task waits for tasks: `waitsFor`.");
							const after = waitsFor === undefined ? undefined : await findAll(waitsFor, root);
							if (body !== undefined) await settings.setGoal({ goal: body }, root);
							const ready = shaped ?? (body === undefined ? undefined : true);
							await store.track(
								{
									task,
									...(labels === undefined ? {} : { labels }),
									...(ready === undefined ? {} : { shaped: ready }),
								},
								root,
							);
							if (after !== undefined) await setAfter(task, after, root);
							if (name !== undefined)
								await withTicks(await root.get(Workspace, { workspace: task }), "rename")?.setName(
									{ name },
									root,
								);
							return null;
						}
						if (waitsFor !== undefined)
							throw no("`waitsFor` is of tasks. A subtask waits for subtasks: `blockedBy`.");
						const card = cardOf(now.cards, subtask);
						if (shaped !== undefined) {
							if (!untouched(card)) throw no("It has started already.");
							const { statuses } = info;
							const to = statuses.find((each) => (shaped ? each.id === SHAPED : each.stage === "backlog"));
							if (to !== undefined) await write.move({ card: card.id, status: to.id, before: "" }, root);
						}
						const claimed = card.labels.includes(CLAIMED) ? [CLAIMED] : [];
						await write.change(
							{
								card: card.id,
								change: {
									...(name === undefined ? {} : { title: name }),
									...(body === undefined ? {} : { description: body }),
									...(labels === undefined ? {} : { labels: [...labels, ...claimed] }),
									...(blockedBy === undefined
										? {}
										: { blockedBy: blockedBy.map((each) => cardOf(now.cards, each).id) }),
								},
							},
							root,
						);
						return null;
					}, ctx),
				comment: ({ task: ref, subtask, text }, ctx) =>
					asServer(async (root) => {
						const task = await find(ref, root);
						if (subtask === undefined) {
							await store.track({ task, comment: { by, at: epochNow(), text } }, root);
							return null;
						}
						const { write, now } = await open(task, root);
						await write.comment({ card: cardOf(now.cards, subtask).id, text, toAgent: false }, root);
						return null;
					}, ctx),
				claim: ({ task: ref, subtask }, ctx) =>
					asServer(async (root) => {
						const { write, now } = await open(await find(ref, root), root);
						const card = cardOf(now.cards, subtask);
						const owner = checklistOwner(now);
						if (owner && owner !== session) throw no("This checklist already has a worker.");
						if (card.labels.includes(CLAIMED)) throw no("Somebody has claimed it already.");
						if (!untouched(card)) throw no("An agent of its own works on it, or did.");
						await write.change({ card: card.id, change: { labels: [...card.labels, CLAIMED] } }, root);
						return null;
					}, ctx),
				close: ({ task: ref, subtask, comment }, ctx) =>
					asServer(async (root) => {
						const task = await find(ref, root);
						const { write, manage, now } = await open(task, root);
						if (subtask === undefined) {
							if (now.cards.some((card) => isOpen(card) && !card.archived && !untouched(card)))
								throw no("Agents still work on it. A person stops it, or approves what they did.");
							if (comment !== undefined)
								await store.track({ task, comment: { by, at: epochNow(), text: comment } }, root);
							await store.track({ task, closed: true }, root);
							return null;
						}
						const card = cardOf(now.cards, subtask);
						// Closing is for questions and notes. Work an agent did lands when a person approves it, never like this.
						if (!untouched(card))
							throw no("An agent of its own worked on it: a person approves that, nobody closes it.");
						if (comment !== undefined)
							await write.comment({ card: card.id, text: comment, toAgent: false }, root);
						await manage.land({ card: card.id }, root);
						return null;
					}, ctx),
				start: ({ task: ref, split = false }, ctx) =>
					asServer(async (root) => {
						const { person } = await maker(root);
						const task = await find(ref, root);
						const begun = await begin(task, { how: split ? "lead" : "one", person }, root);
						return { waitsFor: begun.waitsFor, alone: begun.alone && begun.session === session };
					}, ctx),
			};
		},
		{ admit: ({ session }, principal, self) => admitPresent(session, principal, self) },
	);
}
