// Pi identifies directory sources by path. Don't register the same plugins twice through a symlink.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

const folder = realpathSync(process.argv[2]);
const { sources } = JSON.parse(execFileSync("bin/pi-roam", ["plugin", "sources", "--json"], { encoding: "utf8" }));
const installed = sources.some(({ running, state }) => {
	if (running?.kind !== "dir" || state.kind !== "ready") return false;
	try {
		return realpathSync(running.path) === folder;
	} catch {
		return false;
	}
});
if (!installed) execFileSync("bin/pi-roam", ["plugin", "install", folder, "--yes"], { stdio: "inherit" });
