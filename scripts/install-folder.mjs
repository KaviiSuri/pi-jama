// Pi identifies directory sources by path. Don't register the same plugins twice through a symlink.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";

const folder = realpathSync(process.argv[2]);
const query = (...args) => JSON.parse(execFileSync("bin/pi-roam", [...args, "--json"], { encoding: "utf8" }));
const { sources } = query("plugin", "sources");
function same(path) {
	try {
		return realpathSync(path) === folder;
	} catch {
		return false;
	}
}
const here = ({ running }) => running?.kind === "dir" && same(running.path);
if (folder === realpathSync(".")) {
	const other = sources.find((row) => !here(row) && row.plugins?.includes("badlogic.voice"));
	if (other) {
		console.error(`Voice already comes from ${other.source}. Stop calls and follow README.md → Voice before setup.`);
		process.exit(1);
	}
	// A native pi-jama link is not in the list of registered sources.
	if (query("paths").plugins.some((root) => same(join(root, "pi-jama")))) process.exit(0);
}
if (!sources.some((row) => here(row) && row.state.kind === "ready"))
	execFileSync("bin/pi-roam", ["plugin", "install", folder, "--yes"], { stdio: "inherit" });
