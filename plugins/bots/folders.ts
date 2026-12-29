import { lstat, mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
	type Caller,
	type Ctx,
	forbidden,
	idOf,
	type PiRoamPrincipal,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	machineAnswer,
	machineHome,
	placedLocation,
} from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind, FIRST_DEFAULTS, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./contract.ts";

type Context = Ctx<PiRoamPrincipal>;
// Never use a caller's path for mkdir. Even an empty directory might belong to someone else.
async function allocate(home: string, name: string) {
	const root = join(home, "Bots");
	const stem =
		name
			.replace(/[^a-zA-Z0-9_-]+/g, "-")
			.slice(0, 64)
			.replace(/^-+|-+$/g, "") || "Bot";
	const create = async (path: string) => {
		try {
			await mkdir(path, { mode: 0o700 });
			return true;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
			throw e;
		}
	};
	if (!(await create(root)) && !(await lstat(root)).isDirectory()) throw new Error("Unsafe Bots directory");
	for (let i = 1; i <= 100; i++) {
		const path = join(root, i === 1 ? stem : `${stem}-${i}`);
		if (await create(path)) return path;
	}
	throw new Error("No available bot folder");
}

export async function localFolder(workspace: WorkspaceId, caller: Caller, request: Location | string, ctx: Context) {
	if (caller.kind !== "person") throw forbidden("bots: people only");
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	if (!device) throw forbidden("bots: no local machine");
	const machine = device as MachineId;
	checkMachine(machine, caller, await machineAnswer(await ctx.get(Things, {}), workspace, machine, caller, ctx));
	let folder: string;
	if (typeof request === "string") {
		const home = await machineHome(workspace, machine, ctx);
		if (!home) throw forbidden("bots: no home");
		try {
			folder = await allocate(home, request);
		} catch {
			throw forbidden("bots: mkdir failed", { message: messages.message("failed") });
		}
	} else {
		if (request.machine !== machine || !isAbsolute(request.folder) || request.folder.split(/[\\/]/).includes(".."))
			throw forbidden("bots: invalid folder", { message: messages.message("invalid") });
		folder = request.folder;
	}
	return placedLocation(workspace, { machine, folder }, ctx);
}

// Caller-scoped holds: never edit inherited defaults or configure a session as the server.
export async function changeFolder(
	workspace: WorkspaceId,
	session: WorkspaceId | undefined,
	asked: Location,
	caller: Caller,
	ctx: Context,
) {
	const location = await localFolder(workspace, caller, asked, ctx);
	let move: (() => Promise<unknown>) | undefined;
	if (session) {
		const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "here" });
		const row = (await until(list.list, () => true, ctx)).rows.find((r) => r.fixed && r.letIn);
		const thing = row && idOf(AgentKind, row);
		if (!thing) throw forbidden("bots: no agent");
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing });
		checkMachine(
			location.machine,
			caller,
			await machineAnswer(await ctx.get(Things, {}), session, location.machine, caller, ctx),
		);
		const configure = agent.moveLocation;
		if (!configure) throw forbidden("bots: cannot configure chat");
		const conversation = await until(agent.main, (k) => k !== null, ctx);
		if (!conversation) throw forbidden("bots: no main");
		move = () => configure({ conversation, location }, ctx);
	}
	const list = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "" });
	const row = (await until(list.list, () => true, ctx)).rows.findLast((r) => !r.hidden);
	const thing = row && idOf(SessionDefaultsKind, row);
	const ref = thing ? await ctx.get(SessionDefaultsKind.contract, { workspace, thing }) : undefined;
	const choice = { kind: "folder", location } as const;
	if (ref && row?.from === null) {
		if (!ref.setFields) throw forbidden("bots: cannot edit defaults");
		await ref.setFields({ location: choice }, ctx);
	} else {
		const place = await ctx.get(Workspace, { workspace });
		if (!place.makeThing) throw forbidden("bots: cannot make defaults");
		if (ref && !ref.defaults) throw forbidden("bots: cannot read inherited defaults");
		const start = ref?.defaults ? await until(ref.defaults, () => true, ctx) : FIRST_DEFAULTS;
		await place.makeThing(
			{
				kind: SessionDefaultsKind.name,
				name: "Session defaults",
				input: { defaults: { ...start, location: choice } },
			},
			ctx,
		);
	}
	try {
		await move?.();
	} catch {
		throw forbidden("bots: chat move failed", { message: messages.message("partial") });
	}
}
