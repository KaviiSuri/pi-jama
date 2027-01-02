import {
	arr,
	bool,
	int,
	method,
	obj,
	Server,
	type Static,
	str,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { adda } from "./contract.ts";

export const pinLimit = 50;
export const Pin = obj({ root: int({ min: 1 }) });
export const SetPin = obj({ root: int({ min: 1 }), active: bool() });
export type SetPin = Static<typeof SetPin>;
export const Preview = obj({ root: int(), name: str(), excerpt: str() });
export type Preview = Static<typeof Preview>;
export const Pins = adda.remote("pins", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({ thing: ThingId }),
	state: { items: arr(Pin) },
	methods: { set: method(SetPin), previews: method(obj({}), arr(Preview)) },
	ticks: { write: { gives: ["set"] } },
});
