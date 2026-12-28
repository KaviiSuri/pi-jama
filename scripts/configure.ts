// Everything the setup chooses in a Pi: the default model where there is none, the app a visit opens with, and what every agent is told.
// Safe to run again; it changes nothing else. With a folder it also makes a project there.
//   bin/configure [folder of a git repository] [name]
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { DefaultApp } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { asOwner, idOf, PI_WORKSPACE, ROOT, rows, until, Workspace, withTicks } from "./client.ts";

const PROVIDER = "svx.claude-sub.provider";
const MODEL = { model: "claude-opus-5-5", thinking: "medium" };
const [folder, name = folder === undefined ? "" : basename(resolve(folder))] = process.argv.slice(2);

const agents = join(homedir(), ".pi/agent/AGENTS.md");
const where = readFileSync(join(ROOT, "config/where.md"), "utf8").replace("TRACKER", join(ROOT, "config/tracker.md"));
const texts: Record<string, string> = { "Where you are": where };
if (existsSync(agents)) texts["My global AGENTS.md"] = readFileSync(agents, "utf8");

await asOwner(async (ctx) => {
	const pi = (await ctx.get(Workspace, { workspace: PI_WORKSPACE } as never)) as any;
	const [provider] = await rows(ctx, PI_WORKSPACE as never, PROVIDER);
	const [defaults] = await rows(ctx, PI_WORKSPACE as never, SessionDefaultsKind.name);
	const usual = (await ctx.get(SessionDefaultsKind.contract, {
		workspace: PI_WORKSPACE,
		thing: idOf(SessionDefaultsKind, defaults)!,
	} as never)) as any;
	// A model somebody chose stays; Claude is then one more to pick.
	const { model } = ((await until(usual.defaults, () => true, ctx)) as any) ?? {};
	if (model == null)
		await (withTicks(usual, "edit") as any).setFields({ model: { provider: provider.thing, ...MODEL } }, ctx);
	await (withTicks((await ctx.get(DefaultApp, {} as never)) as any, "set") as any).setApp({ app: CodingApp }, ctx);
	const have = await rows(ctx, PI_WORKSPACE as never, InstructionsKind.name);
	for (const [title, text] of Object.entries(texts)) {
		const row = have.find((each) => each.name === title);
		if (row === undefined) {
			await pi.makeThing({ kind: InstructionsKind.name, name: title, input: { text } }, ctx);
			continue;
		}
		const at = { workspace: PI_WORKSPACE, thing: idOf(InstructionsKind, row)! };
		const ref = (await ctx.get(InstructionsKind.contract, at as never)) as any;
		await (withTicks(ref, "edit") as any).set({ text }, ctx);
	}
	if (folder === undefined) return;
	const [device] = await rows(ctx, PI_WORKSPACE as never, "pi.environments.this-device");
	const input = { folder: resolve(folder), machine: device.thing };
	const { workspace } = await pi.makeWorkspace({ kind: Project.name, name, input }, ctx);
	console.log(workspace);
});
process.exit(0);
