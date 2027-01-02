// Tasks as a session's agents and people work with them: as an issue tracker of the project. A chat that writes its spec
// down becomes the task, once; nothing here starts an agent but `start`.
import {
	epochNow,
	type FacetHost,
	idOf,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { admitPresent, type Root } from "../../lib/option-server.ts";
import { type Card, SHAPED } from "../board/contract.ts";
import { BoardStore } from "../board/server/store.ts";
import { address, endpoint } from "../board/shared/address.ts";
import { activeItems, checklistItem } from "../board/shared/cards.ts";
import { SessionTasks, Task } from "./contract.ts";
import { type BoardNow, chatOf, checklistOwner, taskStart, untouched } from "./facts.ts";
import { leadBrief } from "./lead.ts";
import { messages } from "./messages.ts";
import { TaskStore } from "./store.ts";
import { readable, snapshot } from "./subscriptions.ts";
import {
	assignment,
	begin,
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
} from "./work.ts";

const no = (why: string) => new Error(why);

const NEXT =
	"Saved here. Optional board starts: `start({})` for isolation or `start({split:true})` for authorized delegation. This chat leads delegated work.";
const NEXT_APART =
	"Saved on the parent board without a chat. Starting by task id creates a new session, not led by this chat.";
const QUEUED = "Start already queued. Assignment arrives automatically.";

export function serveSessionTasks(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		SessionTasks,
		({ session }, principal, _admitted, self) => {
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const store = self.get(TaskStore, {});
			const by = principal.kind === "person" ? principal.name || "You" : "agent";
			const asServer = <T>(fn: (root: Root) => Promise<T>, ctx: Root) => runtime.value.host.root(fn, ctx);

			// Promotion preserves the mailbox (and existing claims) but fences the old conversation.
			const live = async (key: SessionId, root: Root) => {
				const route = await (await root.get(BoardStore, {})).route({ key }, root);
				if (route && route.destination !== key) throw no("Helper retired");
				return route?.mailbox ?? key;
			};
			const ownerKey = async (actor: SessionId, card: Card, root: Root) => {
				const mailbox = await live(actor, root);
				return card.assignee === mailbox ? mailbox : actor;
			};
			const renameTask = async (task: WorkspaceId, name: string | undefined, root: Root) => {
				if (name === undefined || name === (await infoOf(task, root)).name) return;
				const rename = withTicks(await root.get(Workspace, { workspace: task }), "rename");
				if (!rename) return;
				await rename.setName({ name }, root);
				await store.track({ task, name }, root);
			};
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
			const next = async (task: WorkspaceId, now: BoardNow, apart: boolean, root: Root) => {
				if (taskStart(now) !== "available") return "";
				if ((await store.tracked({ task }, root)).told) return QUEUED;
				if (!apart) return NEXT;
				return chatOf(now) ? "Starting by task id keeps that task’s original chat in charge." : NEXT_APART;
			};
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
							await renameTask(mine, name, root);
							return { task: mine, link: taskLink(mine), next: await next(mine, now, false, root) };
						}
						if (name === undefined) throw no("A new task needs a `name`.");
						const task = apart ? await newTask(place, name, input, root) : await become(name, input, root);
						if (after !== undefined) await setAfter(task, after, root);
						return { task, link: taskLink(task), next: apart ? NEXT_APART : NEXT };
					}, ctx),
				add: ({ task: ref, name, subtasks, conversation }, ctx) =>
					asServer(async (root) => {
						const at = await where(root);
						if (ref === undefined && at.task === undefined && name === undefined)
							throw no("This chat is in no task yet: say its `name` to make it one, or name a `task`.");
						const input = { shaped: true };
						const apart =
							ref === undefined && !at.task && (conversation !== undefined || (await isLead(at.place, root)));
						const task =
							ref !== undefined || at.task !== undefined
								? await find(ref, root)
								: apart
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
							next: await next(task, now, task !== at.task && (ref !== undefined || apart), root),
							numbers: ids.map((id) => cards.find((card) => card.id === id)!.number),
						};
					}, ctx),
				list: ({ label, closed = false }, ctx) =>
					asServer(async (root) => ({ tasks: await listOf((await where(root)).place, label, closed, root) }), ctx),
				subscribe: ({ conversation, task: ref, subtask = -1, enabled = true }, ctx) =>
					asServer(async (root) => {
						const task = await find(ref, root);
						if (!(await readable(task, ctx))) throw no("Cannot read that task.");
						if (subtask !== -1) cardOf((await open(task, root)).now.cards, subtask);
						const target = address(session, conversation);
						const mailbox = await live(target, root);
						await store.follow({ session: mailbox, task, subtask, enabled }, root);
						if (!enabled) return { text: "Stopped following. Assignment and dependency updates still apply." };
						return snapshot(target, task, subtask, root);
					}, ctx),
				seen: ({ updates }, ctx) => asServer((root) => store.seen({ session, updates }, root), ctx),
				brief: (_args, ctx) =>
					asServer(async (root) => {
						const { place, task } = await where(root);
						const lead =
							task === undefined && (await isLead(place, root))
								? leadBrief(await listOf(place, undefined, false, root))
								: "";

						const queued = task && (await store.tracked({ task }, root)).told ? QUEUED : "";
						return { text: [lead, queued].filter(Boolean).join("\n") };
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
							labels: card.labels,
							...assignment(card, checklistOwner(now), activeItems(now.cards, checklistOwner(now))),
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
							await renameTask(task, name, root);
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
						await write.change(
							{
								card: card.id,
								change: {
									...(name === undefined ? {} : { title: name }),
									...(body === undefined ? {} : { description: body }),
									...(labels === undefined ? {} : { labels }),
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
				claim: ({ task: ref, subtask, assignee: targetId, version, conversation }, ctx) =>
					asServer(async (root) => {
						const task = await find(ref, root);
						const { manage, now } = await open(task, root);
						const card = cardOf(now.cards, subtask);
						const solo = checklistOwner(now);
						const actor = address(session, conversation);
						const owner = await ownerKey(actor, card, root);
						if (solo && !card.assignee && solo !== actor) throw no("This checklist already has a worker.");
						let assignee = targetId ?? actor;
						// Helper names are local to this session. Persist the immutable conversation key, not the reusable name.
						if (targetId && (targetId.includes("~") || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(targetId))) {
							const list = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
							const [row] = (await until(list.list, (l) => l.rows.length > 0, root)).rows;
							const agent = await root.get(AgentKind.contract, {
								workspace: session,
								thing: idOf(AgentKind, row!)!,
							});
							const helpers = (await until(agent.subagents, () => true, root)).rows;
							const child =
								helpers.find((c) => address(session, c.conversation) === targetId) ??
								helpers.find((c) => c.name === targetId);
							if (!child) throw no("No live helper with that name in this session.");
							assignee = address(session, child.conversation);
							await live(assignee, root);
						}
						if ((await store.tracked({ task }, root)).closed) throw no("This task is closed.");
						if (card.assignee && version === undefined) throw no("Somebody has claimed it already.");
						if ((version ?? 0) !== (card.assignmentVersion ?? 0)) throw no("Stale assignment version.");
						if (card.assignee || assignee !== actor) {
							const { place } = await where(root);
							if (
								card.assignee &&
								card.assignee !== owner &&
								actor !== solo &&
								actor !== now.orchestrator.session &&
								(conversation !== undefined || !(await isLead(place, root)))
							)
								throw no("Only the assignee or lead can transfer a claim.");
							if (endpoint(assignee).session !== session) {
								const target = await infoOf(assignee, root);
								if (!target.present || target.kind !== SessionWorkspace.name || !target.parent)
									throw no("No such session.");
								if (target.parent !== place) {
									const parent = await infoOf(target.parent, root);
									if (parent.kind !== Task.name || parent.parent !== place)
										throw no("Assign to a session of this project.");
								}
							}
						}
						await manage.checklist(
							{ card: card.id, session: actor, version: version ?? 0, action: { kind: "claim", assignee } },
							root,
						);
						return { assignee, version: (version ?? 0) + 1 };
					}, ctx),
				close: ({ task: ref, subtask, comment, version, conversation }, ctx) =>
					asServer(async (root) => {
						const task = await find(ref, root);
						const { manage, now } = await open(task, root);
						if (subtask === undefined) {
							if (conversation !== undefined) throw no("Specify the ticket to close.");
							if (now.cards.some((card) => isOpen(card) && !card.archived && !untouched(card)))
								throw no("Agents still work on it. A person stops it, or approves what they did.");
							if (comment !== undefined)
								await store.track({ task, comment: { by, at: epochNow(), text: comment } }, root);
							await store.track({ task, closed: true }, root);
							return null;
						}
						const card = cardOf(now.cards, subtask);
						// Recording evidence never bypasses managed review or lands a branch.
						if (!checklistItem(card))
							throw no("An agent of its own worked on it: a person approves that, nobody closes it.");
						// Legacy calls can only close the initial assignment. A transfer away and back needs a fresh version.
						const current = card.assignmentVersion ?? 0;
						if (current > 1 && version === undefined)
							throw no("Reassigned: close with the current assignment version.");
						await manage.checklist(
							{
								card: card.id,
								session: await ownerKey(address(session, conversation), card, root),
								version: version ?? current,
								action: { kind: "close", ...(comment === undefined ? {} : { comment }) },
							},
							root,
						);
						return null;
					}, ctx),
				start: ({ task: ref, split = false, conversation }, ctx) =>
					asServer(async (root) => {
						const { person } = await maker(root);
						const task = await find(ref, root);
						const actor = address(session, conversation);
						const mailbox = await live(actor, root);
						if (conversation && (await where(root)).task === task)
							throw no(
								"Use claim for your own tickets. Starting this whole task would move or instruct your host session.",
							);
						const begun = await begin(task, { how: split ? "lead" : "one", person }, root);
						// A start by id can have a different initiating chat, even for queued work.
						if (!begun.existing && begun.session !== actor)
							await store.follow({ session: mailbox, task, subtask: -1, enabled: true }, root);
						return {
							session: begun.session,
							existing: begun.existing ?? false,
							waitsFor: begun.waitsFor,
							alone: begun.alone && begun.session === session,
						};
					}, ctx),
			};
		},
		{ admit: ({ session }, principal, self) => admitPresent(session, principal, self) },
	);
}
