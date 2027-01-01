import { method, obj, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { chatPlugin } from "./plugin.ts";
export const Attachment = chatPlugin.remote("attachment", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		send: method(
			obj({ requestId: str(), name: str(), caption: str(), label: str(), path: str(), machine: MachineId }),
		),
	},
});
