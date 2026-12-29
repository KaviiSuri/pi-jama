import {
	method,
	obj,
	oneOf,
	str,
	arr,
	bool,
	viewer,
	Server,
} from "@earendil-works/pi-roam/v1";
import { cavePlugin as cave } from "./plugin.ts";
export { cave };
export const messages = cave.messages({
	en: { title: "The Cave", read: "Open journal" },
});
export const page = cave.thing("journal", {
	version: 1,
	state: { ready: bool() },
	ticks: {
		read: {
			label: messages.message("read"),
			for: "people",
			gives: ["ready"],
			atLeast: viewer,
		},
	},
	input: obj({}),
});
export const view = cave.view("write");
const address = {
	section: oneOf("Morning Pages", "Scratch"),
	day: str({ max: 10 }),
};
export const journal = cave.remote("notes", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { ready: bool() },
	methods: {
		wiki: method(
			obj({ path: str({ max: 500 }) }),
			obj({
				paths: arr(str()),
				text: str(),
				edges: arr(obj({ from: str(), to: str() })),
			}),
		),
		read: method(obj(address), obj({ text: str(), days: arr(str()) })),
		append: method(
			obj({ ...address, base: str(), entry: str({ min: 1, max: 200000 }) }),
			str(),
		),
	},
});
export const pages = cave.selection("pages", {
	kinds: [page],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
