// An option of Pi's own start composer, for a plugin to add. Pi has no way for a plugin to change what Send does, so Send
// is untouched: the server keeps whether the option is on, and the session the composer made asks before its agent's
// first request (`option-server.ts`, `option-worker.ts`).
import {
	bool,
	lit,
	method,
	obj,
	type Plugin,
	Server,
	SessionId,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";

type Named = Plugin<"any.plugin">;

/** Whether sessions made in a place from now on have the option. */
const optionOf = (plugin: Named) =>
	plugin.remote("start-option", {
		version: 1,
		params: { place: WorkspaceId },
		hostAddress: () => Server(),
		admission: obj({}),
		methods: { choose: method(obj({ on: bool() })) },
	});

/** What the option does to a new session, asked by its own worker. */
const beginOf = (plugin: Named) =>
	plugin.remote("start-with", {
		version: 1,
		params: { session: SessionId },
		hostAddress: () => Server(),
		admission: obj({}),
		methods: {
			/** `text`: the person's first words. */
			begin: method(
				obj({ text: str({ max: 50_000 }) }),
				union([
					obj({ kind: lit("go") }),
					/** Said to its agent with every request of its first run. */
					obj({ kind: lit("note"), note: str() }),
					/** Its run is being ended: no model is asked. */
					obj({ kind: lit("end") }),
				]),
			),
		},
	});

export type StartOption = ReturnType<typeof optionOf>;
export type StartWith = ReturnType<typeof beginOf>;
/** Both are in the names of the plugin that adds the option. */
export const startOption = (plugin: { readonly name: string }): StartOption => optionOf(plugin as Named);
export const startWith = (plugin: { readonly name: string }): StartWith => beginOf(plugin as Named);

/** A text's first line as a name. */
export function nameOf(text: string): string {
	const line = (text.trim().split("\n")[0] ?? "").replace(/^[#>*\-\s]+/, "").trim();
	return line.length <= 60 ? line : `${line.slice(0, 59).replace(/\s+\S*$/, "")}…`;
}
