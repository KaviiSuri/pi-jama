import { createHash } from "node:crypto";
import {
	and,
	arr,
	bool,
	constant,
	defineFacet,
	epochNow,
	eq,
	evolveTable,
	forbidden,
	int,
	invalid,
	json,
	lt,
	method,
	obj,
	opt,
	queries,
	query,
	str,
	ThingId,
	type Tx,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { People, thingServer, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { Attachment, Contents, Upload } from "./attachment.ts";
import { attachmentStore, prepare } from "./attachment-store.ts";
import { Continuation, Origin } from "./continuation.ts";
import { adda, Channel, fields, Log, Post, pageSize, Reply, request, Space } from "./contract.ts";
import { checkBotRoom, checkPair, logAccess, serveDM } from "./dm-server.ts";
import { edit, Patch, revision } from "./edit.ts";
import { ExternalReplies, PrivateTarget, Receipt, Replay, Source } from "./external.ts";
import { type Mention, Mentions, sameMentions } from "./mention.ts";
import { mentionCheck } from "./mention-server.ts";
import { pinMembers, pinStore, servePins } from "./pin-server.ts";
import { servePresence } from "./presence-server.ts";
import { PrivateSelection } from "./private-selection.ts";
import { Changed, reaction, Summary, target, targets } from "./reaction.ts";
import { Changes, Members, setReaction, summaries, Totals } from "./reaction-store.ts";

import { serveSearch } from "./search-server.ts";
import { serveTyping } from "./typing-server.ts";
import { batch, Cursor, Notice, Root, Seen } from "./unread.ts";
import { Cursors, Follows, followerCheck, notify, Pending, seen } from "./unread-store.ts";

const reader = { thing: ThingId, person: fields.person };
type Reader = { thing: ThingId; person: Post["person"] };
const RowsV1 = adda.table("posts", {
	version: 1,
	columns: { thing: ThingId, ...fields, request: str(), text: str() },
	key: ["thing", "id"],
	indexes: { retry: ["person", "request", "thing", "id"] },
});
const RowsV2 = evolveTable(RowsV1, (t) => t.add("replies", int({ default: 0 })));
const RepliesV1 = adda.table("replies", {
	version: 1,
	columns: { thing: ThingId, ...fields, request: str(), text: str(), root: int(), position: int() },
	key: ["thing", "id"],
	indexes: { retry: ["person", "request", "thing", "id"], thread: ["root", "thing", "id"] },
});
const mentionColumn = opt(json(Mentions, { version: 1 }));
const RowsV3 = evolveTable(RowsV2, (t) => t.add("mentions", mentionColumn));
const RepliesV2 = evolveTable(RepliesV1, (t) => t.add("mentions", mentionColumn));
const RepliesV3 = evolveTable(RepliesV2, (t) => t.add("bot", opt(WorkspaceId)));
const RepliesV4 = evolveTable(RepliesV3, (t) => t.add("origin", opt(json(Origin, { version: 1 }))));
// Original request validation survives replacement without keeping old text or tokens.
const mutation = opt(json(obj({ version: int(), deleted: bool(), digest: str() }), { version: 1 }));
const RowsV4 = evolveTable(RowsV3, (t) => t.add("mutation", mutation));
const RepliesV5 = evolveTable(RepliesV4, (t) => t.add("mutation", mutation));
// Keep file identity independent of the original text digest, including on legacy edits.
const fileColumn = opt(json(obj({ hash: str(), attachment: opt(Attachment) }), { version: 1 }));
const Rows = evolveTable(RowsV4, (t) => t.add("file", fileColumn));
const Replies = evolveTable(RepliesV5, (t) => t.add("file", fileColumn));
const Edits = adda.table("edits", {
	version: 1,
	columns: { thing: ThingId, id: int(), kind: str(), version: int() },
	key: ["thing", "kind", "id"],
	indexes: { latest: ["thing", "version", "kind", "id"] },
});
function digest({ text, mentions }: { text: string; mentions?: readonly Mention[] }) {
	return createHash("sha256")
		.update(JSON.stringify([text, (mentions ?? []).map((m) => [m.person, m.name, m.start])]))
		.digest("hex");
}
type Revision = {
	file?: { hash: string; attachment?: Attachment };
	mutation?: { version: number; deleted: boolean; digest: string };
};
// Version zero is the original content. Comparing text alone misses edit-then-restore.
function stale(row: Revision, expected = 0) {
	return row.mutation?.deleted || (row.mutation?.version ?? 0) !== expected;
}
function modified({ mutation }: Revision) {
	return mutation ? { revision: mutation.version, ...(mutation.deleted ? { deleted: true } : {}) } : {};
}
const History = adda.local("history", {
	version: 7,
	params: {},
	members: {
		...pinMembers,
		download: method(obj({ thing: ThingId, ...target }), Contents),
		edits: queries(Changed, { inChannel: obj({ thing: ThingId }) }),
		edit: method(obj({ ...reader, ...edit })),
		patches: method(obj({ thing: ThingId, targets }), arr(Patch)),
		root: method(obj({ thing: ThingId, root: int(), revision: opt(revision) }), fields.text),
		verify: method(PrivateTarget),
		receipt: method(Receipt, int()),
		source: method(Replay, Source),
		cursors: queries(Cursor, { mine: obj(reader) }),
		following: queries(Root, { mine: obj(reader) }),
		unread: queries(Notice, { mine: obj(reader) }),
		follow: method(obj({ ...reader, root: int(), active: bool() })),
		seen: method(obj({ ...reader, items: Seen })),
		changes: queries(Changed, { inChannel: obj({ thing: ThingId }) }),
		react: method(obj({ thing: ThingId, person: fields.person, ...reaction })),
		reactions: method(obj({ thing: ThingId, person: fields.person, targets }), arr(Summary)),
		recent: queries(Reply, { inChannel: obj({ thing: ThingId }) }),
		reply: method(
			obj({
				workspace: WorkspaceId,
				thing: ThingId,
				root: int(),
				bot: opt(WorkspaceId),
				revision: opt(revision),
				selection: opt(PrivateSelection),
				continuation: opt(Continuation),
				request,
				person: fields.person,
				name: fields.name,
				text: fields.text,
				mentions: opt(Mentions),
				upload: opt(Upload),
			}),
			int(),
		),
		thread: method(obj({ thing: ThingId, root: int(), before: int() }), arr(Reply)),
		posts: queries(Post, { inChannel: obj({ thing: ThingId }) }),
		append: method(
			obj({
				thing: ThingId,
				request,
				person: fields.person,
				name: fields.name,
				text: fields.text,
				mentions: opt(Mentions),
				upload: opt(Upload),
			}),
			int(),
		),
		older: method(obj({ thing: ThingId, before: int() }), arr(Post)),
		clear: method(obj({ thing: ThingId })),
	},
});
function post({ id, person, name, text, at, replies, mentions, file, mutation }: Post & Revision) {
	return {
		id,
		person,
		name,
		text,
		at,
		replies,
		...modified({ mutation }),
		...(file?.attachment ? { attachment: file.attachment } : {}),
		...(mentions ? { mentions } : {}),
	};
}
function reply({
	id,
	root,
	person,
	name,
	text,
	at,
	position,
	mentions,
	bot,
	origin,
	file,
	mutation,
}: Revision &
	Omit<Post, "replies"> & {
		root: number;
		position: number;
		bot?: WorkspaceId | undefined;
		origin?: Origin | undefined;
	}): Reply {
	const common = { id, root, name, text, at, position, ...modified({ mutation }) };
	return bot
		? { ...common, bot: true, ...(origin ? { origin } : {}) }
		: {
				...common,
				person,
				...(file?.attachment ? { attachment: file.attachment } : {}),
				...(mentions ? { mentions } : {}),
			};
}
function recent(thing: ThingId) {
	return query(Replies)
		.where((r) => eq(r.thing, thing))
		.orderBy((r) => r.id, "desc");
}
function newest(thing: ThingId, before?: number) {
	return query(Rows)
		.where((r) => (before === undefined ? eq(r.thing, thing) : and(eq(r.thing, thing), lt(r.id, before))))
		.orderBy((r) => r.id, "desc");
}
export default defineFacet((host) => {
	serveDM(host);
	servePresence(host);
	servePins(host, (self) => self.get(History, {}));
	serveTyping(host);
	serveSearch(host, (self) => self.get(History, {}));
	host.serve(ExternalReplies, (_, self) => {
		const history = self.get(History, {});
		return {
			receipt: (args, ctx) => history.receipt(args, ctx),
			source: (args, ctx) => history.source(args, ctx),
			verify: (args, ctx) => history.verify(args, ctx),
			root: (args, ctx) => history.root(args, ctx),
			publish: async (args, ctx) => {
				await checkBotRoom(args, ctx);
				return history.reply(args, ctx);
			},
		};
	});
	host.serve(History, (_, self) => {
		const rows = self.table(Rows);
		const files = attachmentStore(self);
		const pins = pinStore(self, async (tx, thing, id) => {
			const row = await tx.get(rows, { thing, id });
			return row?.mutation?.deleted ? undefined : row;
		});
		const edits = self.table(Edits);
		const latest = (thing: ThingId) =>
			query(Edits)
				.where((r) => eq(r.thing, thing))
				.orderBy((r) => r.version, "desc");
		const replies = self.table(Replies);
		// Selection IDs are local to one Log. A preview is a claim, not source text.
		const verify = async (tx: Tx, { root, thing, selection }: PrivateTarget) => {
			const parent = await tx.get(rows, { thing, id: root });
			if (!parent || stale(parent, selection.revision)) throw forbidden("Unknown thread");
			let previous = -1;
			for (const { reply, text, revision } of selection.items) {
				if (reply <= previous) throw forbidden("Invalid message selection");
				previous = reply;
				const row =
					reply === 0 ? await tx.get(rows, { thing, id: root }) : await tx.get(replies, { thing, id: reply });
				if (!row || stale(row, revision) || row.text !== text || ("root" in row && (row.root !== root || row.bot)))
					throw forbidden("Selected message unavailable");
			}
			return null;
		};
		// Derive the public attribution from committed rows, never the caller's label or tag.
		const replay = async (tx: Tx, { thing, root, bot, continuation: c }: Replay) => {
			const parent = await tx.get(rows, { thing, id: root });
			const from = await tx.get(replies, { thing, id: c.reply });
			const handoff = c.kind === "handoff";
			if (
				!parent ||
				stale(parent, c.revision) ||
				parent.text !== c.original ||
				!from?.bot ||
				from.root !== root ||
				from.text !== c.text ||
				from.name !== c.name ||
				(handoff ? bot === from.bot || from.origin?.handedOff : bot !== from.bot)
			)
				throw forbidden("Bot reply unavailable");
			let position = 0;
			if (c.question) {
				const q = await tx.get(replies, { thing, id: c.question.reply });
				if (
					!q ||
					stale(q, c.question.revision) ||
					q.root !== root ||
					q.bot ||
					q.position <= from.position ||
					q.text !== c.question.text
				)
					throw forbidden("Question unavailable");
				position = q.position;
			}
			const origin: Origin = {
				kind: c.kind,
				reply: from.id,
				name: from.name,
				handedOff: handoff || !!from.origin?.handedOff,
				...(c.question ? { question: c.question.reply } : {}),
			};
			return { origin, source: { bot: from.bot, position, latest: parent.replies } };
		};
		const inbox = {
			follows: self.table(Follows),
			pending: self.table(Pending),
			cursors: self.table(Cursors),
		};
		const checkFollowers = followerCheck(self, inbox);
		const store = { members: self.table(Members), totals: self.table(Totals), changes: self.table(Changes) };
		return {
			...pins.members,
			edits: self.queries(
				edits,
				{
					reads: ["kind", "id", "version"],
					map: ({ id, kind, version }) => ({
						id,
						kind: kind === "post" ? ("post" as const) : ("reply" as const),
						version,
					}),
				},
				{ inChannel: ({ thing }: { thing: ThingId }) => latest(thing) },
			),
			download: ({ thing, kind, id }, ctx) =>
				self.tx(async (tx) => {
					const row = kind === "post" ? await tx.get(rows, { thing, id }) : await tx.get(replies, { thing, id });
					return files.read(tx, { thing, kind, id }, row?.mutation?.deleted ? undefined : row?.file?.attachment);
				}, ctx),
			patches: ({ thing, targets }, ctx) =>
				self.tx(async (tx) => {
					const result: Patch[] = [];
					for (const { kind, id } of targets) {
						const row =
							kind === "post" ? await tx.get(rows, { thing, id }) : await tx.get(replies, { thing, id });
						if (row?.mutation)
							result.push({
								kind,
								id,
								text: row.text,
								revision: row.mutation.version,
								deleted: row.mutation.deleted,
							});
					}
					return result;
				}, ctx),
			edit: ({ thing, person, id, kind, revision, text }, ctx) =>
				self.tx(async (tx) => {
					const key = { thing, id };
					const row = kind === "post" ? await tx.get(rows, key) : await tx.get(replies, key);
					if (!row || row.person !== person || ("bot" in row && row.bot) || row.mutation?.deleted)
						throw forbidden("Only the original author can change this message");
					if ((row.mutation?.version ?? 0) !== revision)
						throw invalid("args", "Message changed. Reopen it before editing.");
					if (text !== undefined && !text.trim()) throw invalid("args", "Empty message");
					const version = ((await tx.page(edits, latest(thing), 1)).items[0]?.version ?? 0) + 1;
					const deleted = text === undefined;
					const { mentions, ...rest } = row;
					const next = {
						...rest,
						...(deleted && row.file ? { file: { hash: row.file.hash } } : {}),
						text: text ?? "Message deleted",
						mutation: { version, deleted, digest: row.mutation?.digest ?? digest(row) },
					};
					const root = "root" in next ? next.root : id,
						reply = kind === "post" ? 0 : id;
					if ("root" in next) tx.put(replies, next);
					else tx.put(rows, next);
					tx.put(edits, { thing, kind, id, version });
					if (deleted) {
						if (row.file) files.remove(tx, { thing, kind, id });
						if (kind === "post") pins.remove(tx, thing, id);
						tx.deleteWhere(inbox.pending, (r) => and(eq(r.thing, thing), eq(r.root, root), eq(r.reply, reply)));
					} else
						for (const { person } of mentions ?? []) {
							const notice = { thing, person, root, reply };
							if (!(await tx.get(inbox.pending, notice))?.mention) continue;
							if (reply && (await tx.get(inbox.follows, { thing, person, root })))
								tx.put(inbox.pending, { ...notice, mention: false });
							else tx.delete(inbox.pending, notice);
						}
					return null;
				}, ctx),
			// Use the publication retry index even if the reply has scrolled off the live page.
			receipt: ({ thing, root, bot, person, request }, ctx) =>
				self.tx(async (tx) => {
					const retry = query(Replies).where((r) =>
						and(eq(r.person, person), eq(r.request, request), eq(r.thing, thing)),
					);
					const row = (await tx.page(replies, retry, 1)).items[0];
					if (!row) return 0;
					if (row.root !== root || row.bot !== bot) throw forbidden("Delivery mismatch");
					return row.id;
				}, ctx),
			source: (args, ctx) => self.tx(async (tx) => (await replay(tx, args)).source, ctx),
			verify: async (target, ctx) => {
				await checkPair(target, ctx);
				return self.tx((tx) => verify(tx, target), ctx);
			},
			root: ({ thing, root, revision }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { thing, id: root });
					if (!row || row.mutation?.deleted || (revision !== undefined && stale(row, revision)))
						throw invalid("args", "Unknown message");
					return row.text;
				}, ctx),
			cursors: self.queries(
				inbox.cursors,
				{ map: ({ through }) => ({ through }), reads: ["through"] },
				{
					mine: ({ thing, person }: Reader) =>
						query(Cursors).where((r) => and(eq(r.thing, thing), eq(r.person, person))),
				},
			),
			following: self.queries(
				inbox.follows,
				{ map: ({ root }) => ({ root }), reads: ["root"] },
				{
					mine: ({ thing, person }: Reader) =>
						query(Follows).where((r) => and(eq(r.thing, thing), eq(r.person, person))),
				},
			),
			unread: self.queries(
				inbox.pending,
				{ map: ({ root, reply, mention }) => ({ root, reply, mention }), reads: ["root", "reply", "mention"] },
				{
					mine: ({ thing, person }: Reader) =>
						query(Pending)
							.where((r) => and(eq(r.thing, thing), eq(r.person, person)))
							.orderBy((r) => r.root)
							.orderBy((r) => r.reply),
				},
			),
			follow: ({ thing, person, root, active }, ctx) =>
				self.tx(async (tx) => {
					if (!(await tx.get(rows, { thing, id: root }))) throw invalid("args", "Unknown thread");
					const key = { thing, person, root };
					if (active) tx.put(inbox.follows, key);
					else tx.delete(inbox.follows, key);
					return null;
				}, ctx),
			seen: ({ thing, person, items }, ctx) =>
				self.tx(async (tx) => {
					for (const { root, reply } of items) {
						const exists = reply
							? (await tx.get(replies, { thing, id: reply }))?.root === root
							: await tx.get(rows, { thing, id: root });
						if (!exists) throw invalid("args", "Unknown message");
					}
					await seen(tx, inbox, { thing, person }, items);
					return null;
				}, ctx),
			changes: self.queries(
				store.changes,
				{
					map: ({ kind, id, version }) => ({
						kind: kind === "post" ? ("post" as const) : ("reply" as const),
						id,
						version,
					}),
					reads: ["kind", "id", "version"],
				},
				{ inChannel: ({ thing }: { thing: ThingId }) => query(Changes).where((r) => eq(r.thing, thing)) },
			),
			react: (args, ctx) =>
				self.tx(async (tx) => {
					const { thing, id, kind } = args;
					const message =
						kind === "post" ? await tx.get(rows, { thing, id }) : await tx.get(replies, { thing, id });
					if (!message || message.mutation?.deleted) throw invalid("args", "Unknown message");
					return setReaction(tx, store, args);
				}, ctx),
			reactions: (args, ctx) => self.tx((tx) => summaries(tx, store, args), ctx),
			recent: self.queries(
				replies,
				{
					map: reply,
					reads: [
						"id",
						"person",
						"name",
						"text",
						"at",
						"root",
						"position",
						"mentions",
						"bot",
						"origin",
						"mutation",
						"file",
					],
				},
				{ inChannel: ({ thing }: { thing: ThingId }) => recent(thing) },
			),
			reply: async ({ workspace, selection, continuation, revision, upload, ...args }, ctx) => {
				if (upload && args.bot) throw forbidden("People only");
				const file = upload ? prepare(upload) : undefined;
				const followers = await checkFollowers(workspace, args.thing, args.root, ctx);
				const target = selection ? { ...args, workspace, selection } : undefined;
				if (target) await checkPair(target, ctx);
				return self.tx(async (tx) => {
					if (target) await verify(tx, target);
					const { thing, root, person, request } = args;
					let origin: Origin | undefined;
					if (continuation) {
						if (!args.bot || selection) throw forbidden("Invalid continuation");
						origin = (await replay(tx, { thing, root, bot: args.bot, continuation })).origin;
					}
					const parent = await tx.get(rows, { thing, id: root });
					if (!parent || (args.bot && !selection && !continuation && stale(parent, revision)))
						throw invalid("args", "Unknown message");
					const retry = query(Replies).where((r) =>
						and(eq(r.person, person), eq(r.request, request), eq(r.thing, thing)),
					);
					const previous = (await tx.page(replies, retry, 1)).items[0];
					if (previous) {
						if (
							previous.file?.hash !== file?.hash ||
							previous.bot !== args.bot ||
							previous.origin?.kind !== origin?.kind ||
							previous.origin?.reply !== origin?.reply ||
							previous.origin?.question !== origin?.question ||
							previous.root !== root ||
							(previous.mutation
								? previous.mutation.digest !== digest(args)
								: previous.text !== args.text || !sameMentions(previous.mentions, args.mentions))
						)
							throw invalid("args", "Request already used");
						return previous.id;
					}
					const id = ((await tx.page(replies, recent(thing), 1)).items[0]?.id ?? 0) + 1;
					const position = parent.replies + 1;
					tx.put(rows, { ...parent, replies: position });
					if (upload) files.put(tx, { thing, kind: "reply", id }, upload.data);
					tx.put(replies, {
						...args,
						...(file ? { file } : {}),
						...(origin ? { origin } : {}),
						id,
						position,
						at: epochNow(),
					});
					await notify(tx, inbox, args.bot ? { thing } : args, root, { id, followers });
					return id;
				}, ctx);
			},
			thread: ({ thing, root, before }, ctx) =>
				self.tx(async (tx) => {
					const page = query(Replies)
						.where((r) => and(eq(r.root, root), eq(r.thing, thing), lt(r.id, before)))
						.orderBy((r) => r.id, "desc");
					return (await tx.page(replies, page, pageSize)).items.map(reply).reverse();
				}, ctx),
			posts: self.queries(
				rows,
				{ map: post, reads: ["id", "person", "name", "text", "at", "replies", "mentions", "mutation", "file"] },
				{ inChannel: ({ thing }: { thing: ThingId }) => newest(thing) },
			),
			append: ({ upload, ...args }, ctx) =>
				self.tx(async (tx) => {
					const file = upload ? prepare(upload) : undefined;
					const { person, request, thing } = args;
					const retry = query(Rows).where((r) =>
						and(eq(r.person, person), eq(r.request, request), eq(r.thing, thing)),
					);
					const previous = (await tx.page(rows, retry, 1)).items[0];
					if (previous) {
						if (previous.file?.hash !== file?.hash) throw invalid("args", "Request already used");
						if (
							previous.mutation
								? previous.mutation.digest !== digest(args)
								: previous.text !== args.text || !sameMentions(previous.mentions, args.mentions)
						)
							throw invalid("args", "Request already used");
						return previous.id;
					}
					const id = ((await tx.page(rows, newest(thing), 1)).items[0]?.id ?? 0) + 1;
					if (upload) files.put(tx, { thing, kind: "post", id }, upload.data);
					tx.put(rows, { ...args, ...(file ? { file } : {}), id, replies: 0, at: epochNow() });
					await notify(tx, inbox, args, id);
					return id;
				}, ctx),
			older: ({ thing, before }, ctx) =>
				self.tx(
					async (tx) => (await tx.page(rows, newest(thing, before), pageSize)).items.map(post).reverse(),
					ctx,
				),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					pins.clear(tx, thing);
					files.clear(tx, thing);
					tx.deleteWhere(edits, (r) => eq(r.thing, thing));
					tx.deleteWhere(inbox.follows, (r) => eq(r.thing, thing));
					tx.deleteWhere(inbox.pending, (r) => eq(r.thing, thing));
					tx.deleteWhere(inbox.cursors, (r) => eq(r.thing, thing));

					tx.deleteWhere(store.members, (r) => eq(r.thing, thing));
					tx.deleteWhere(store.totals, (r) => eq(r.thing, thing));
					tx.deleteWhere(store.changes, (r) => eq(r.thing, thing));
					tx.deleteWhere(replies, (r) => eq(r.thing, thing));
					tx.deleteWhere(rows, (r) => eq(r.thing, thing));
					return null;
				}, ctx),
		};
	});
	workspaceServer(host, Space, { making: async () => ({ things: [] }) });
	workspaceServer(host, Channel, {
		making: async () => ({ things: [{ kind: Log, name: "Messages", fixed: true, input: {} }] }),
	});
	thingServer(host, Log, {
		implement: ({ thing, self, caller, workspace }) => {
			const checkMentions = mentionCheck(self, workspace, thing);
			const access = logAccess(self, workspace, caller);
			const history = self.get(History, {});
			const people = self.get(People, {});
			const me = caller.kind === "person" ? { thing, person: caller.person } : null;
			const reader = () => {
				access.check();
				if (!me) throw forbidden("People only");
				return me;
			};
			const author = async (ctx: Parameters<typeof people.named>[1]) => {
				if (caller.kind !== "person") throw forbidden("People only");
				const author = await people.named({ person: caller.person }, ctx);
				if (!author) throw forbidden("Unknown person");
				return { person: caller.person, name: author.name };
			};
			return {
				download: (args, ctx) => {
					reader();
					return history.download({ ...args, thing }, ctx);
				},
				edit: (args, ctx) => history.edit({ ...args, ...reader() }, ctx),
				patches: (args, ctx) => {
					access.check();
					return history.patches({ ...args, thing }, ctx);
				},
				edits: () => access.page(self.liveQuery(history.edits.inChannel, { thing }, { first: pageSize })),
				cursor: () => (me ? access.page(self.liveQuery(history.cursors.mine, me, { first: 1 })) : constant([])),
				following: () =>
					me ? access.page(self.list("following", [[history.following.mine, me]]).value) : constant([]),
				unread: () =>
					me ? access.page(self.liveQuery(history.unread.mine, me, { first: batch + 1 })) : constant([]),
				follow: (args, ctx) => history.follow({ ...args, ...reader() }, ctx),
				seen: ({ items }, ctx) => history.seen({ ...reader(), items }, ctx),
				recent: () => access.page(self.liveQuery(history.recent.inChannel, { thing }, { first: pageSize })),
				thread: (args, ctx) => {
					access.check();
					return history.thread({ ...args, thing }, ctx);
				},
				reactionChange: () => access.page(self.liveQuery(history.changes.inChannel, { thing }, { first: 1 })),
				reactions: ({ targets }, ctx) => {
					access.check();
					if (caller.kind !== "person") throw forbidden("People only");
					return history.reactions({ thing, targets, person: caller.person }, ctx);
				},
				react: async (args, ctx) => {
					access.check();
					return history.react({ ...args, thing, person: (await author(ctx)).person }, ctx);
				},
				reply: async (args, ctx) => {
					access.check();
					if (!args.text.trim()) throw invalid("args", "Empty message");
					await checkMentions(args, ctx);
					const { root, request, text, mentions, upload } = args;
					return history.reply(
						{
							root,
							request,
							text,
							mentions,
							upload,
							workspace,
							thing,
							...(await author(ctx)),
						},
						ctx,
					);
				},
				latest: () => access.page(self.liveQuery(history.posts.inChannel, { thing }, { first: pageSize })),
				older: ({ before }, ctx) => {
					access.check();
					return history.older({ thing, before }, ctx);
				},
				send: async (args, ctx) => {
					access.check();
					if (!args.text.trim()) throw invalid("args", "Empty message");
					await checkMentions(args, ctx);
					return history.append({ thing, ...args, ...(await author(ctx)) }, ctx);
				},
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(History, {})).clear({ thing }, ctx);
		},
	});
});
