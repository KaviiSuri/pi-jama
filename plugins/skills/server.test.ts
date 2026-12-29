import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Library } from "./contract.ts";

test("owner manages a local Pi project but cannot redirect a project write", async () => {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "skill-project-")));
	const server = await testServer({ plugins: [import.meta.dirname] }, context);
	try {
		const person = await server.client(await owner(server, context), context);
		await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			const by = { kind: "person", person: await things.owner({}, ctx) } as const;
			await makeWorkspace(
				things,
				Project,
				{ workspace: await things.pi({}, ctx), name: "Mint", input: { folder: ids.folder(folder), machine }, by },
				ctx,
			);
		}, context);
		await person.root(async (ctx) => {
			const api = await ctx.get(Library, {});
			assert.deepEqual(await api.places({}, ctx), [{ name: "Mint", folder }]);
			const change = {
				project: folder,
				action: "create" as const,
				id: "mint",
				scope: "project",
				files: [{ path: "SKILL.md", text: "---\ndescription: Test\n---\n" }],
				source: "",
				target: "",
				revision: "",
				stamp: "",
			};
			await assert.rejects(api.change({ ...change, project: join(folder, "unknown") }, ctx));
			await api.change(change, ctx);
			assert.ok((await api.list({ project: folder }, ctx)).some((r) => r.id === "mint" && r.scope === "project"));
		}, context);
	} finally {
		await server.close(context);
		await rm(folder, { force: true, recursive: true });
	}
});
