import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { memoryPlugin as memory } from "./plugin.ts";
export { memory };
export const messages = memory.messages({ en: { title: "Memory", problem: (text: string) => text } });
export const Page = memory.thing("page", {
	version: 1,
	input: obj({}),
	ticks: { read: { label: messages.message("title"), atLeast: viewer } },
	seed: { name: "Memory", input: {} },
});
export const Pages = memory.selection("pages", { kinds: [Page], depth: "everything", sort: [] });
export const View = memory.view("page");
export const names = ["search", "read", "remember", "update", "forget", "history"] as const;
export const Tools = memory.thing("tools", toolSwitches(names, "Memory"));
const text = { summary: str({ min: 1, max: 400 }), details: str({ max: 16000 }) };
const key = { id: str(), revision: int() };
const fields = {
	...key,
	project: str(),
	topic: str(),
	archived: bool(),
	importance: int(),
	summary: str(),
	pinned: bool(),
	updated: int(),
};
export const hit = obj(fields);
export const entry = obj({ ...fields, details: str(), reason: str(), source: str(), kind: str(), tags: str() });
export type Hit = Static<typeof hit>;
export type Entry = Static<typeof entry>;
const remote = { version: 1, hostAddress: () => Server(), admission: obj({}) };
export const Library = memory.remote("library", {
	...remote,
	params: {},
	methods: {
		projects: method(obj({}), arr(obj({ id: str(), name: str() }))),
		list: method(obj({ project: str(), query: str({ max: 200 }), offset: int() }), arr(hit)),
		history: method(obj({ id: str() }), arr(entry)),
		save: method(obj({ ...key, ...text, pinned: bool() })),
		remove: method(obj({ ...key, includePending: opt(bool()) })),
		restore: method(obj(key)),
	},
});
export const Search = obj({ query: str({ max: 200 }) });
export const Hits = obj({ matches: arr(hit), passages: opt(arr(obj({ file: str(), line: int(), text: str() }))) });
export const Read = obj({ id: str() });
const scope = oneOf("global", "project");
const reason = str({ min: 1, max: 500 });
export const History = obj({ id: str(), limit: opt(int({ min: 1, max: 100 })) });
export const Versions = obj({ versions: arr(entry) });
const metadata = {
	pinned: opt(bool()),
	kind: opt(oneOf("fact", "preference", "decision", "procedure", "episode", "reference")),
	importance: opt(int({ min: 0, max: 100 })),
	tags: opt(str({ max: 400 })),
};
export const Remember = obj({
	...text,
	scope,
	...metadata,
	topic: opt(str({ min: 1, max: 100 })),
	reason: opt(reason),
});
export const Update = obj({ ...key, ...text, scope, ...metadata, reason });
export const Forget = obj({ ...key, scope, reason });
export const Desk = memory.remote("desk", {
	...remote,
	params: { session: SessionId },
	methods: {
		prompt: method(obj({ query: opt(str({ max: 8000 })) }), str()),
		search: method(Search, Hits),
		read: method(Read, entry),
		history: method(History, Versions),
		remember: method(Remember, hit),
		update: method(Update, hit),
		forget: method(Forget, hit),
	},
});
