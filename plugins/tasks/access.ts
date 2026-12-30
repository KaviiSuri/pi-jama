import {
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { TaskTools } from "./contract.ts";
export async function canFollow(workspace: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const list = await ctx.get(ThingsList, { workspace, kind: TaskTools.name, from: "" });
	const { rows } = await until(list.list, () => true, ctx);
	for (const row of rows) {
		const thing = idOf(TaskTools, row);
		if (!thing) continue;
		const use = withTicks(await ctx.get(TaskTools.contract, { workspace, thing }), "use");
		if (!use) continue;
		const disabled = await until(use.disabled, () => true, ctx);
		return !disabled.includes("read") && !disabled.includes("subscribe");
	}
	return false;
}
