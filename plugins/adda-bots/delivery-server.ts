import { createHash, randomUUID } from "node:crypto";
import {
	type FacetHost,
	forbidden,
	method,
	nullable,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { bridge } from "./contract.ts";

// The digest binds the server-rendered provider text AND its source identifiers.
// Only a correlation key survives restart, never a grant, prompt or model output.
export function fingerprint(parts: unknown[]) {
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
const key = { key: str() };
const pair = { ...key, request: str() };
const pending = bridge.table("pending-deliveries", { version: 1, columns: pair, key: ["key"] });
export const Attempts = bridge.local("deliveries", {
	version: 1,
	params: {},
	members: {
		find: method(obj(key), nullable(str())),
		begin: method(obj(key), str()),
		acknowledge: method(obj(pair)),
	},
});
export function serveAttempts(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Attempts, (_, self) => {
		const table = self.table(pending);
		return {
			find: (args, c) => self.tx(async (tx) => (await tx.get(table, args))?.request ?? null, c),
			begin: (args, c) =>
				self.tx(async (tx) => {
					if (await tx.get(table, args)) throw forbidden("Check previous bot delivery");
					const request = `bot:${randomUUID()}`;
					tx.put(table, { ...args, request });
					return request;
				}, c),
			acknowledge: ({ key, request }, c) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, { key }))?.request === request) tx.delete(table, { key });
					return null;
				}, c),
		};
	});
}
