// Only for a stopped, disposable npm copy. Never edit an app-managed runtime.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [, , action, folder] = process.argv;
if (!["apply", "rollback"].includes(action) || !folder)
	throw Error("Expected apply|rollback /tmp/pi185.XXXXXX");
const root = realpathSync(folder);
if (dirname(root) !== realpathSync("/tmp") || !/^pi185\.[\w-]+$/.test(basename(root)))
	throw Error("Expected a disposable /tmp/pi185.* directory");
const pkg = join(root, "node_modules/@earendil-works/pi-roam");
const file = join(pkg, "plugins/transcript/list/plain-list.tsx");
if (realpathSync(file) !== file) throw Error("Refusing symlinked source");
const meta = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
if (meta.name !== "@earendil-works/pi-roam" || meta.version !== "1.12.0")
	throw Error("Unrecognized Pi Roam version");
const stock = "length - s.from + STEP_ROWS <= TRIM_PAST";
const fixed =
	"length - (s.from - STEP_ROWS <= 1 ? 0 : s.from - STEP_ROWS) <= TRIM_PAST";
const current = readFileSync(file, "utf8");
const original = current.replace(fixed, stock);
if (
	createHash("sha256").update(original).digest("hex") !==
	"22d72e2397b10bbcfb1fdde63bc9c75d39b721202228a4be8dd126e136765732"
)
	throw Error("Unrecognized PlainList source");
const patched = original.replace(stock, fixed);
if (patched === original || (current !== original && current !== patched))
	throw Error("Unexpected guard");
const next = action === "apply" ? patched : original;
if (next !== current) {
	const temp = `${file}.${process.pid}.tmp`;
	writeFileSync(temp, next, { flag: "wx" });
	renameSync(temp, file);
}
console.log(next === current ? "Already in requested state" : action);
