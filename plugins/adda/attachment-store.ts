import { createHash } from "node:crypto";
import {
	eq,
	forbidden,
	int,
	invalid,
	type PiRoamPrincipal,
	type StoreSelf,
	str,
	ThingId,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { type Attachment, attachmentLimit, basename, type Upload } from "./attachment.ts";
import { adda } from "./contract.ts";
import type { Target } from "./reaction.ts";

// Chord method arguments support bytes, table columns do not. Keep the encoded
// payload in a separate table, never in message pages, live queries or bot inputs.
const Files = adda.table("attachments", {
	version: 1,
	columns: { thing: ThingId, kind: str(), id: int(), data: str() },
	key: ["thing", "kind", "id"],
});
type Key = Target & { thing: ThingId };
export function prepare(upload: Upload) {
	const size = upload.data.byteLength;
	if (!size || size > attachmentLimit) throw invalid("args", "Invalid file size");
	const attachment = { name: basename(upload.name), size };
	const hash = createHash("sha256").update(JSON.stringify(attachment.name)).update(upload.data).digest("hex");
	return { attachment, hash };
}
export function attachmentStore(self: StoreSelf<PiRoamPrincipal>) {
	const files = self.table(Files);
	return {
		put(tx: Tx, key: Key, data: Uint8Array) {
			tx.put(files, { ...key, data: Buffer.from(data).toString("base64") });
		},
		async read(tx: Tx, key: Key, attachment: Attachment | undefined) {
			if (!attachment) throw forbidden("File unavailable");
			const row = await tx.get(files, key);
			if (!row) throw forbidden("File unavailable");
			const data = Buffer.from(row.data, "base64");
			if (data.byteLength !== attachment.size) throw forbidden("File unavailable");
			return new Uint8Array(data);
		},
		remove: (tx: Tx, key: Key) => tx.delete(files, key),
		clear: (tx: Tx, thing: ThingId) => tx.deleteWhere(files, (r) => eq(r.thing, thing)),
	};
}
