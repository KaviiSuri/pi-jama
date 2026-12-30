import {
	admin,
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	plugin,
	Server,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
export const skills = plugin("kavii.skills");
export const messages = skills.messages({ en: { title: "Skill library", problem: (text: string) => text } });
export const Page = skills.thing("dashboard", {
	version: 1,
	input: obj({}),
	ticks: { read: { label: messages.message("title"), atLeast: viewer } },
	make: { atLeast: admin },
});
export const View = skills.view("library");
const file = obj({ path: str(), text: str() });
const hit = obj({ name: str(), source: str(), installs: int() });
const row = obj({
	scope: str(),
	id: str(),
	name: str(),
	description: str(),
	disabled: bool(),
	path: str(),
	source: str(),
	revision: str(),
});
const place = obj({ name: str(), folder: str() });
const location = { project: str(), scope: str(), id: str() };
const change = obj({
	...location,
	action: oneOf("create", "save", "enable", "disable", "remove", "copy", "move", "update"),
	files: arr(file),
	stamp: str(),
	source: str(),
	revision: str(),
	target: str(),
});
export type Change = Static<typeof change>;
export type Row = Static<typeof row>;
export type Hit = Static<typeof hit>;
export type File = Static<typeof file>;
export type Place = Static<typeof place>;
export const Library = skills.remote("library-api", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		places: method(obj({}), arr(place)),
		list: method(obj({ project: str() }), arr(row)),
		read: method(obj(location), obj({ files: arr(file), stamp: str(), modified: bool() })),
		change: method(change),
		search: method(obj({ query: str({ max: 150 }) }), arr(hit)),
		preview: method(
			obj({ source: str(), name: str() }),
			obj({ name: str(), source: str(), revision: str(), files: arr(file) }),
		),
	},
});

export const LibraryPages = skills.selection("pages", { kinds: [Page], depth: "everything", sort: [] });
