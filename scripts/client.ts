// A signed-in owner client of the Pi over its page link, for scripts: what a browser would call, without one.
// Its sign-in is made from an owner link and kept in the Pi's own data folder (0600), never in this repository.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHost, webSocketLink } from "@earendil-works/chord";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { WebSocket } from "ws";

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const NAME = process.env.PI_NAME ?? "default";
export const PORT = Number(process.env.PI_PORT ?? 8799);
const TOKEN = join(homedir(), "Library/Application Support/Pi/pis", NAME, "script-token");
export type Root = Ctx<PiRoamPrincipal>;

async function token(): Promise<string> {
	if (existsSync(TOKEN)) {
		const kept = readFileSync(TOKEN, "utf8").trim();
		const ok = await fetch(`http://127.0.0.1:${PORT}/_pi-roam/signed-in`, {
			headers: { authorization: `Bearer ${kept}` },
		});
		if (ok.status !== 401) return kept;
	}
	const said = execFileSync(join(ROOT, "bin/pi-roam"), ["login", "--link"], { encoding: "utf8" });
	const secret = /owner\/#(\S+)/.exec(said)?.[1];
	if (secret === undefined) throw new Error("no owner link");
	const answer = await fetch(`http://127.0.0.1:${PORT}/_pi-roam/sign-in/owner/`, {
		method: "POST",
		headers: { "content-type": "application/json", "user-agent": "pi-jama" },
		body: JSON.stringify({ token: secret }),
	});
	const { token: made } = (await answer.json()) as { token?: string };
	if (made === undefined) throw new Error(`the owner link was refused (${answer.status})`);
	writeFileSync(TOKEN, made, { mode: 0o600 });
	chmodSync(TOKEN, 0o600);
	return made;
}

/** Runs `fn` as the owner, then closes the link. */
export async function asOwner<T>(fn: (ctx: Root) => Promise<T>): Promise<T> {
	const socket = new WebSocket(`ws://127.0.0.1:${PORT}/chord`, {
		headers: { authorization: `Bearer ${await token()}` },
	});
	const client = createHost<PiRoamPrincipal>({ onError: (error) => console.error("client:", error) });
	client.connect(webSocketLink(socket as never), { principal: { kind: "server" } } as never, BACKGROUND_CONTEXT);
	await client.load([], BACKGROUND_CONTEXT);
	try {
		return (await client.root(fn as never, BACKGROUND_CONTEXT)) as T;
	} finally {
		socket.terminate();
	}
}

export const soon = (ctx: Root, ms = 30_000) => withAbortSignal(AbortSignal.timeout(ms), ctx) as Root;

/** The things of a kind in a place. */
export async function rows(ctx: Root, workspace: WorkspaceId, kind: string, from: "" | "here" = "") {
	const list = await ctx.get(ThingsList, { workspace, kind, from } as never);
	return ((await until((list as any).list, (now: any) => now !== undefined, soon(ctx))) as any).rows as any[];
}

export async function agentOf(ctx: Root, session: SessionId) {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" } as never);
	const [row] = ((await until((list as any).list, (now: any) => now.rows.length > 0, soon(ctx))) as any).rows;
	return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row)! } as never) as any;
}

export async function transcript(ctx: Root, session: SessionId, limit = 100) {
	const agent = await agentOf(ctx, session);
	const main = await until(agent.main, (key: unknown) => key !== null, soon(ctx));
	const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: main } as never), "read") as any;
	return (await feed.entries({ limit, order: "descending" }, ctx)) as any;
}

export { idOf, PI_WORKSPACE, until, Workspace, withTicks };
