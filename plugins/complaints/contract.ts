// The complaint box: one in Pi, for the agents of every session. A complaint names what it is about, and those about the
// same thing are one row on the page, so what goes wrong often is seen first.
import {
	admin,
	arr,
	described,
	EpochMs,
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
import { messages } from "./messages.ts";
import { complaintsPlugin } from "./plugin.ts";

/** What it cost, the worst first. */
export const COSTS = ["blocked", "detour", "annoyance"] as const;

export const COMPLAIN = {
	about: described(
		str({ min: 1, max: 100 }),
		"What is at fault, by its exact name and nothing more: a tool, a skill, a file, an instruction. Complaints about the same name are counted together.",
	),
	problem: described(
		str({ min: 1, max: 1_000 }),
		"What you did, what you expected and what happened instead, with the exact error if there was one. No secrets.",
	),
	cost: described(
		oneOf(...COSTS),
		"`blocked`: you had to give something up; `detour`: you lost several steps; `annoyance`: it was only unclear.",
	),
	idea: opt(described(str({ min: 1, max: 500 }), "What would have spared you this, if you know.")),
};

export const Complaint = obj({
	id: str(),
	/** As the agent wrote it. */
	about: str(),
	problem: str(),
	cost: oneOf(...COSTS),
	/** `""`: none. */
	idea: str(),
	session: SessionId,
	/** The chat's name and that of the place it is in, when it complained. */
	chat: str(),
	place: str(),
	at: EpochMs,
	/** When it was marked as fixed, in ms; 0: it is open. */
	fixedAt: int(),
});
export type Complaint = Static<typeof Complaint>;

/** What complaints are counted together by: `about` without the marks around it. */
export const keyOf = (about: string): string =>
	about
		.replaceAll("`", "")
		.trim()
		.replace(/^tools\./, "")
		.replace(/\(\)$/, "")
		.replace(/\s+/g, " ")
		.toLowerCase();

export type Group = {
	readonly key: string;
	readonly about: string;
	/** The newest first. */
	readonly complaints: readonly Complaint[];
	readonly chats: number;
	readonly worst: Complaint["cost"];
};

/** Complaints by what they are about: what most chats ran into first, then what cost the most. */
export function groupsOf(complaints: readonly Complaint[]): Group[] {
	const byKey = new Map<string, Complaint[]>();
	for (const each of complaints) {
		const key = keyOf(each.about);
		byKey.set(key, [...(byKey.get(key) ?? []), each]);
	}
	const costOf = (cost: Complaint["cost"]) => COSTS.indexOf(cost);
	return [...byKey]
		.map(([key, own]) => {
			const newest = own.toSorted((a, b) => (a.id < b.id ? 1 : -1));
			return {
				key,
				about: newest[0]!.about,
				complaints: newest,
				chats: new Set(own.map((each) => each.session)).size,
				worst: COSTS[Math.min(...own.map((each) => costOf(each.cost)))]!,
			};
		})
		.sort(
			(a, b) =>
				b.chats - a.chats ||
				costOf(a.worst) - costOf(b.worst) ||
				b.complaints.length - a.complaints.length ||
				(a.complaints[0]!.id < b.complaints[0]!.id ? 1 : -1),
		);
}

/** `seen`: the id of the newest complaint that was looked at; one that came later stays open. */
export const FIXED = {
	about: str({ min: 1, max: 100 }),
	seen: described(str(), "Its `seen` from the list: what came in later stays open."),
};

/** What the page shows, for the owner: complaints come from every chat. */
export const Box = complaintsPlugin.remote("box", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		open: arr(Complaint),
		/** The latest ones only. */
		fixed: arr(Complaint),
	},
	methods: {
		fix: method(obj(FIXED)),
		/** Takes back the last time it was marked as fixed. */
		reopen: method(obj({ about: str() })),
	},
});

export const LISTED = obj({
	complaints: arr(
		obj({
			about: str(),
			times: int(),
			chats: int(),
			worst: oneOf(...COSTS),
			seen: str(),
			/** The newest ones. */
			latest: arr(obj({ problem: str(), idea: str(), cost: oneOf(...COSTS), chat: str(), at: EpochMs })),
		}),
	),
});

/** The box for a session's own agents. */
export const Desk = complaintsPlugin.remote("desk", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		complain: method(obj(COMPLAIN)),
		list: method(obj({}), LISTED),
		fix: method(obj(FIXED)),
	},
});

/** The page, a thing in Pi, so the sidebar has a row for it. It holds nothing. */
export const ComplaintsPage = complaintsPlugin.thing("dashboard", {
	version: 1,
	input: obj({}),
	ticks: { read: { label: messages.message("complaints"), atLeast: viewer } },
	make: { atLeast: admin },
});
export const ComplaintsView = complaintsPlugin.view("page");

export const SWITCHES = ["complain", "list", "fix"] as const;
// A seeded thing is permanently fixed in Global. Keep the switch contract but let Ops own it.
const { seed: _seed, ...triage } = toolSwitches(SWITCHES, "Complaint box");
export const ComplaintTools = complaintsPlugin.thing("triage", triage);

export const ComplaintPages = complaintsPlugin.selection("pages", {
	kinds: [ComplaintsPage],
	depth: "everything",
	sort: [],
});
