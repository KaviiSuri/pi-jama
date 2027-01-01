// The tools of every agent near a board: cards, their files, and reporting on the agent's own card.

import {
	arr,
	bool,
	idOf,
	lastName,
	nullable,
	obj,
	oneOf,
	opt,
	str,
	ThingsList,
	until,
	type WorkspaceId,
	WorkspaceId as WorkspaceIdSchema,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { chord, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	topLevel,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { checkArtifact } from "../../inbox/check-artifact.ts";
import { AskFields, faultOf } from "../../inbox/contract.ts";
import {
	BoardId,
	BoardKind,
	Card,
	CardChange,
	CardDetail,
	CardId,
	CHUNK,
	FILE_MAX,
	type FileId,
	IMAGE_TYPES,
	NewCard,
} from "../contract.ts";
import { address, endpoint } from "../shared/address.ts";
import {
	type Board,
	board,
	CARD_FROM,
	downloaded,
	FROM,
	OWN,
	oneCard,
	PICTURE_MAX,
	type Root,
	read,
	shortLine,
	work,
	write,
} from "./access.ts";

export function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description: `Makes the board of a place (${WORKSPACE_FROM}; one per place), for the repository in \`folder\` (a full path; left out: subtasks get sessions but no worktrees). Answers \`{ board }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceIdSchema),
			name: str({ min: 1, max: 200 }),
			location: opt(obj({ machine: str({ min: 1 }), folder: str({ min: 1 }) })),
		}),
		structuredOutputSchema: obj({ board: BoardId }),
		execute: async ({ workspace, name, location }, _api, context) =>
			answered({
				board: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							workspace as WorkspaceId | undefined,
							BoardKind,
							{ name, input: location === undefined ? {} : { location: location as never } },
							ctx,
						),
					context,
				),
			}),
	});
}

export function cards() {
	return defineTool({
		name: "cards",
		description: `Lists a board's subtasks (${FROM}), archived ones left out. Answers \`{ cards }\`.`,
		parameters: obj(board),
		structuredOutputSchema: obj({ cards: arr(Card) }),
		replay: "safe",
		execute: async ({ board: id }, _api, context) =>
			answered({
				cards: await chord(async (ctx) => {
					const all = await until((await read(id, ctx)).cards, () => true, ctx);
					return all.filter((each) => !each.archived);
				}, context),
			}),
	});
}

export function card() {
	return defineTool({
		name: "card",
		description: `Reads a subtask's description, thread and attachments (${FROM}; ${CARD_FROM}).`,
		parameters: obj(oneCard),
		structuredOutputSchema: CardDetail,
		replay: "safe",
		execute: async ({ board: id, card: which }, _api, context) =>
			answered(await chord(async (ctx) => (await read(id, ctx)).card({ card: which }, ctx), context)),
	});
}

/** How long a subtask's title may be when an agent writes it: it is a name in the sidebar. */
const TITLE_MAX = 32;

export function create() {
	return defineTool({
		name: "create",
		description:
			`Makes subtasks, all or none (${FROM}). Titles are names of two to four words. Each says when it begins (\`begin\`). \`models\`: the model for the subtask at the ` +
			"same place, where the project's usual one doesn't fit (null: the usual). Answers their ids in order.",
		parameters: obj({
			...board,
			cards: arr(NewCard, { min: 1, max: 50 }),
			models: opt(
				arr(nullable(obj({ model: str({ min: 1, max: 200 }), thinking: opt(str({ min: 1, max: 40 })) })), {
					max: 50,
				}),
			),
		}),
		structuredOutputSchema: obj({ cards: arr(CardId) }),
		execute: async ({ board: id, cards: made, models }, _api, context) => {
			const long = made.find((card) => card.title.length > TITLE_MAX);
			if (long !== undefined)
				throw new Error(
					`“${long.title}” is too long for the sidebar: at most ${TITLE_MAX} characters, the rest in the description.`,
				);
			return answered({
				cards: await chord(async (ctx) => {
					const target = await write(id, ctx);
					// One with a model of its own begins only once that is written down.
					const own = (index: number) => models?.[index] ?? undefined;
					const ids = await target.create(
						{
							cards: made.map((card, index) =>
								own(index) === undefined ? card : { ...card, begin: "backlog" },
							),
						},
						ctx,
					);
					for (const [index, which] of ids.entries()) {
						const wanted = own(index);
						if (wanted === undefined) continue;
						await target.setModel({ card: which, model: wanted.model, thinking: wanted.thinking ?? "" }, ctx);
						if (made[index]?.begin !== "backlog")
							await target.change({ card: which, change: { autoStart: true } }, ctx);
					}
					return ids;
				}, context),
			});
		},
	});
}

export function edit() {
	return defineTool({
		name: "edit",
		description: `Changes a subtask's title, description, labels or blockers (${FROM}; ${CARD_FROM}); what you leave out stays.`,
		parameters: obj({ ...oneCard, change: CardChange }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, change }, _api, context) => {
			await chord(async (ctx) => (await write(id, ctx)).change({ card: which, change }, ctx), context);
			return answered({});
		},
	});
}

export function start() {
	return defineTool({
		name: "start",
		description: `Starts a subtask: a native helper under the task lead by default (independent:true for a separate session) begins work, or the subtask is queued until the board has room (it limits how many work at once) (${FROM}; ${CARD_FROM}).`,
		parameters: obj({ ...oneCard, independent: opt(bool()) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, independent }, _api, context) => {
			await chord(async (ctx) => (await write(id, ctx)).start({ card: which, independent }, ctx), context);
			return answered({});
		},
	});
}

export function comment() {
	return defineTool({
		name: "comment",
		description:
			`Writes a comment on a subtask (${FROM}; ${CARD_FROM}): decisions and findings worth keeping, not progress. ` +
			"`toAgent`: also put it in front of that subtask's agent; use it only when the agent must act on it.",
		parameters: obj({ ...oneCard, text: str({ min: 1, max: 50_000 }), toAgent: opt(bool()) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board: id, card: which, text, toAgent }, _api, context) => {
			await chord(
				async (ctx) => (await write(id, ctx)).comment({ card: which, text, toAgent: toAgent === true }, ctx),
				context,
			);
			return answered({});
		},
	});
}

/** Reads `path` where the agent works and puts it on the board; its id. */
async function uploaded(
	target: Board["upload"],
	env: ExecutionEnv | undefined,
	path: string,
	ctx: Root,
): Promise<FileId> {
	if (env === undefined) throw new Error("You work on no machine here, so there is no file to attach.");
	const info = await env.fileInfo(path, ctx);
	if (!info.ok) throw new Error(`${path}: ${info.error.message}`);
	if (info.value.size > FILE_MAX) throw new Error(`${path} is larger than 100 MB.`);
	const data = await env.readBinaryFile(path, ctx);
	if (!data.ok) throw new Error(`${path}: ${data.error.message}`);
	if (target === undefined) throw new Error("You may not write to this board.");
	const name = lastName(path);
	const mime = typeOf(name);
	let file: FileId | undefined;
	let offset = 0;
	do {
		const piece = data.value.subarray(offset, offset + CHUNK);
		const done = offset + piece.length >= data.value.length;
		file = await target({ ...(file === undefined ? {} : { file }), name, mime, offset, data: piece, done }, ctx);
		offset += piece.length;
	} while (offset < data.value.length);
	return file;
}

const TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	mp4: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	pdf: "application/pdf",
	txt: "text/plain",
	log: "text/plain",
	md: "text/markdown",
	json: "application/json",
};

function typeOf(name: string): string {
	return TYPES[name.split(".").at(-1)?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

const Paths = arr(str({ min: 1 }), { max: 20 });

export function attach() {
	return defineTool({
		name: "attach",
		description: `Attaches files from where you work (\`paths\`) to a subtask, with a comment (${FROM}; ${CARD_FROM}). Screenshots show on the subtask.`,
		parameters: obj({ ...oneCard, paths: Paths, text: opt(str({ max: 50_000 })) }),
		structuredOutputSchema: obj({ files: arr(str()) }),
		execute: async ({ board: id, card: which, paths, text }, api, context) =>
			answered({
				files: await chord(async (ctx) => {
					const target = await write(id, ctx);
					const files: FileId[] = [];
					for (const path of paths) files.push(await uploaded(target.upload, api.env, path, ctx));
					await target.comment({ card: which, text: text ?? "", files, toAgent: false }, ctx);
					return files;
				}, context),
			}),
	});
}

export function attachment() {
	return defineTool({
		name: "attachment",
		description:
			`Opens an attachment of a subtask (${FROM}; \`file\` from card or a message): shows you a picture; anything else is ` +
			"copied to a temporary folder where you work and its path answered.",
		parameters: obj({ ...board, file: str({ min: 1 }) }),
		structuredOutputSchema: obj({ name: str(), path: opt(str()) }),
		execute: async ({ board: id, file }, api, context) => {
			const { info, data } = await chord(
				async (ctx) => downloaded(await read(id, ctx), file, FILE_MAX, ctx),
				context,
			);
			if (data === undefined) throw new Error("The file is too large.");
			if (IMAGE_TYPES.includes(info.mime) && data.length <= PICTURE_MAX)
				return {
					output: [
						{ type: "image" as const, data: data.toString("base64"), mimeType: info.mime },
						{ type: "text" as const, text: info.name },
					],
					structuredOutput: { name: info.name },
				};
			if (api.env === undefined) throw new Error("You work on no machine here, so the file can't be copied.");
			const folder = await api.env.createTempDir("kanban-", context);
			if (!folder.ok) throw folder.error;
			// The name is someone's words: only its last part, and never a hidden or parent folder.
			const path = await api.env.joinPath(
				[folder.value, lastName(info.name).replace(/^\.+/, "") || "file"],
				context,
			);
			if (!path.ok) throw path.error;
			const written = await api.env.writeFile(path.value, data, context);
			if (!written.ok) throw written.error;
			return answered({ name: info.name, path: path.value });
		},
	});
}

export function followUp() {
	return defineTool({
		name: "follow-up",
		description:
			"Record a requested follow-up in this chat. Choose and prepare your checkout first. Pass the finished card id, absolute worktree root and checked-out branch. This does not create or switch branches. End the turn after calling; the assignment arrives here.",
		parameters: obj({
			board: opt(BoardId),
			card: CardId,
			title: shortLine(TITLE_MAX),
			description: str({ min: 1, max: 20000 }),
			worktree: str({ min: 1 }),
			branch: str({ min: 1 }),
		}),
		structuredOutputSchema: obj({ card: CardId }),
		execute: async ({ board, card, ...input }, _api, context) =>
			answered({
				card: await chord(async (ctx) => {
					const { conversation, target } = await ownWork(board, card, ctx, _api, true);
					return target.followUp({ conversation, card, ...input }, ctx);
				}, context),
			}),
	});
}

const reportTarget = { board: opt(BoardId), card: opt(CardId) };

/** Explicit ids still work. Never guess between assignments or bypass the server's ownership check. */
async function ownWork(
	board: BoardId | undefined,
	card: CardId | undefined,
	ctx: Root,
	api: ToolExecutionApi,
	completed = false,
) {
	if (ctx.principal?.kind !== "worker") throw new Error("Only the assigned worker can report.");
	const session = ctx.principal.session;
	const owner = (await topLevel(api, ctx)) ? session : address(session, conversationKey(api.conversationId));
	const list = await ctx.get(ThingsList, { workspace: session, kind: BoardKind.name, from: "" });
	const { rows } = await until(list.list, () => true, ctx);
	const matches = [];
	for (const row of rows) {
		const id = idOf(BoardKind, row);
		if (!id || (board !== undefined && board !== id)) continue;
		const cards = await until((await read(id, ctx)).cards, () => true, ctx);
		for (const c of cards)
			if (
				c.session === owner &&
				!c.promotion &&
				!c.archived &&
				(completed ? c.stage === "done" : c.stage === "working" || c.stage === "review") &&
				(card === undefined || card === c.id)
			)
				matches.push({ id, card: c.id });
	}
	if (matches.length !== 1)
		throw new Error("No unique assignment for this session. Supply board and card from the assignment.");
	const match = matches[0]!;
	return { ...match, conversation: endpoint(owner).conversation, target: await work(match.id, ctx) };
}

export function waitFor() {
	return defineTool({
		name: "wait-for",
		description: `Park your subtask without a review, question or reminder. Use evidence for an external result already requested or paused to stop until resumed. State what is missing. Resume with progress after new input. ${OWN}`,
		parameters: obj({ ...reportTarget, reason: oneOf("evidence", "paused"), text: str({ min: 1, max: 180 }) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, card: which, ...input }, _api, context) => {
			await chord(async (ctx) => {
				const { conversation, target, card } = await ownWork(board, which, ctx, _api);
				await target.waitFor({ conversation, card, ...input }, ctx);
			}, context);
			return answered({});
		},
	});
}

export function progress() {
	return defineTool({
		name: "progress",
		description: `Says in one short line what you are doing now; people see it on the subtask. ${OWN}`,
		parameters: obj({ ...reportTarget, text: str({ min: 1, max: 200 }) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, card: which, text }, _api, context) => {
			await chord(async (ctx) => {
				const { conversation, target, card } = await ownWork(board, which, ctx, _api);
				await target.progress({ conversation, card, text }, ctx);
			}, context);
			return answered({});
		},
	});
}

const Summary = str({ min: 1, max: 20_000 });

export function ready() {
	return defineTool({
		name: "ready",
		description:
			`Offers your subtask for review once your work is committed. People read \`changed\` and \`tests\` and decide by ` +
			"them. `changed`: what someone using it can do now that they couldn't before, one plain sentence, no file or function " +
			'names. `tests`: what passed, like "72 pass, 6 new". `summary` is the rest, folded away. `screenshots` are files ' +
			"that show it. It goes directly to Inbox; you " +
			`hear only what should change. ${OWN}`,
		parameters: obj({
			...reportTarget,
			changed: shortLine(100),
			tests: shortLine(70),
			summary: opt(str({ max: 6_000 })),
			screenshots: opt(Paths),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ board, card: which, changed, tests, summary, screenshots }, api, context) => {
			await chord(async (ctx) => {
				const { conversation, target, card, id } = await ownWork(board, which, ctx, api);
				await target.checkReady({ conversation, card }, ctx);
				const files: FileId[] = [];
				const upload = (screenshots ?? []).length === 0 ? undefined : (await write(id, ctx)).upload;
				for (const path of screenshots ?? []) files.push(await uploaded(upload, api.env, path, ctx));
				const line = (text: string) => text.replace(/\s+/g, " ").trim();
				await target.ready(
					{ conversation, card, changed: line(changed), tests: line(tests), summary: summary ?? "", files },
					ctx,
				);
			}, context);
			return answered({});
		},
	});
}

export function ask() {
	return defineTool({
		name: "ask",
		description:
			`Asks what you can't settle yourself. This goes directly to Inbox. The answer ` +
			`comes to this conversation. End your turn after it. ${OWN}`,
		parameters: obj({ ...reportTarget, ...AskFields }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, card: which, ...asked }, _api, context) => {
			const fault = faultOf(asked);
			if (fault !== undefined) throw new Error(fault);
			await chord(async (ctx) => {
				const { conversation, target, card } = await ownWork(board, which, ctx, _api);
				await checkArtifact(asked.artifact, ctx);
				await target.ask({ conversation, card, ask: asked }, ctx);
			}, context);
			return answered({});
		},
	});
}

export function block() {
	return defineTool({
		name: "block",
		description: `Your subtask has to wait for other subtasks (\`on\`, their ids). Then end your turn: you are woken once they are done. ${OWN}`,
		parameters: obj({ ...reportTarget, on: arr(CardId, { min: 1, max: 50 }) }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, card: which, on }, _api, context) => {
			await chord(async (ctx) => {
				const { conversation, target, card } = await ownWork(board, which, ctx, _api);
				await target.block({ conversation, card, on }, ctx);
			}, context);
			return answered({});
		},
	});
}

export function finish() {
	return defineTool({
		name: "finish",
		description: `Your subtask is done and there is nothing to land: research, a question answered. \`summary\` is the result. ${OWN}`,
		parameters: obj({ ...reportTarget, summary: Summary }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, card: which, summary }, _api, context) => {
			await chord(async (ctx) => {
				const { conversation, target, card } = await ownWork(board, which, ctx, _api);
				await target.finish({ conversation, card, summary }, ctx);
			}, context);
			return answered({});
		},
	});
}

export function land() {
	return defineTool({
		name: "land",
		description: `Lands your subtask without a review, on boards that allow it; elsewhere use ready. It happens once your turn ends. ${OWN}`,
		parameters: obj({ ...reportTarget, summary: Summary }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, card: which, summary }, _api, context) => {
			await chord(async (ctx) => {
				const { conversation, target, card } = await ownWork(board, which, ctx, _api);
				await target.agentLand({ conversation, card, summary }, ctx);
			}, context);
			return answered({});
		},
	});
}
