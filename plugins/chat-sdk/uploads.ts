import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";

// Publish complete files only. Replaying a pending input must neither overwrite nor duplicate its attachment.
export async function attach(root: string, session: WorkspaceId, request: string, label: string, bytes: Buffer) {
	if (!/^[\w-]+$/.test(session) || !/^[-\w.]+$/.test(label)) throw new Error("Unsafe attachment");
	const folder = join(root, session);
	for (const dir of [root, folder]) {
		await mkdir(dir, { recursive: true, mode: 0o700 });
		if (!(await lstat(dir)).isDirectory()) throw new Error("Unsafe uploads directory");
	}
	const prefix = createHash("sha256").update(request).digest("hex").slice(0, 8);
	const path = join(folder, `${prefix}-${label}`);
	const tmp = join(folder, `.telegram-${randomUUID()}`);
	try {
		await writeFile(tmp, bytes, { flag: "wx", mode: 0o600 });
		try {
			await link(tmp, path);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			const stat = await lstat(path);
			if (!stat.isFile() || stat.size !== bytes.length || !(await readFile(path)).equals(bytes))
				throw new Error("Attachment conflict");
		}
		return path;
	} finally {
		await unlink(tmp).catch((error) => {
			if (error.code !== "ENOENT") throw error;
		});
	}
}
