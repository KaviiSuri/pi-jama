import {
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	invalid,
	type NamedQuery,
	type PiRoamPrincipal,
	type Self,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { givesTo } from "@earendil-works/pi-roam/v1/server";
import { Log, type Post, type Reply } from "./contract.ts";
import { logAccess } from "./dm-server.ts";
import { Find, type Hit } from "./search.ts";

// Read the same public projections used by the timeline. In particular, a bot
// reply has a display name but need not have a person, and no sponsor is read.
type Stream = {
	inChannel: {
		page: (
			args: { thing: ThingId },
			n: number,
			c: Context,
			options: { after?: string },
		) => Promise<{ items: (Post | Reply)[]; next?: string }>;
	};
};
async function scan(stream: Stream, thing: ThingId, after: string | null, needle: string, c: Context) {
	const hits: Hit[] = [];
	// Bound work on a sparse query and stop after a page with hits. Neither the
	// scanned transcript nor a separate copy of the text is kept for searching.
	for (let i = 0; after !== null && i < 20 && hits.length === 0; i++) {
		const page = await stream.inChannel.page({ thing }, 25, c, after ? { after } : {});
		for (const row of page.items) {
			if (row.deleted) continue;
			const index = row.text.toLowerCase().indexOf(needle);
			if (index < 0) continue;
			const start = Math.max(0, index - 48),
				end = start + 180;
			const excerpt = (start ? "…" : "") + row.text.slice(start, end) + (end < row.text.length ? "…" : "");
			hits.push({
				root: "root" in row ? row.root : row.id,
				reply: "root" in row ? row.id : 0,
				name: row.name,
				bot: "bot" in row,
				at: row.at,
				excerpt,
			});
		}
		after = page.next ?? null;
	}
	return { hits, after };
}
export function serveSearch(
	host: FacetHost<PiRoamPrincipal>,
	history: (self: Self<PiRoamPrincipal>) => {
		posts: Stream;
		recent: Stream;
		edits: { inChannel: NamedQuery<{ version: number; kind: "post" | "reply"; id: number }, { thing: ThingId }> };
	},
) {
	host.serve(
		Find,
		(_params, _principal, { thing }, self) => {
			const source = history(self);
			const latest = self.liveQuery(source.edits.inChannel, { thing }, { first: 1 });
			return {
				revision: self.derive([latest], ([p]) => p.rows[0]?.version ?? 0),
				search: async (args, c) => {
					const needle = args.text.trim().toLowerCase();
					if (!needle) throw invalid("args", "Enter search text");
					const [posts, replies] = await Promise.all([
						scan(source.posts, thing, args.posts, needle, c),
						scan(source.recent, thing, args.replies, needle, c),
					]);
					return {
						posts: posts.after,
						replies: replies.after,
						hits: [...posts.hits, ...replies.hits].sort((a, b) => b.at - a.at),
					};
				},
			};
		},
		{
			admit: ({ workspace }, principal, self) => {
				const denied = deny("Search unavailable");
				if (principal.kind !== "person") return constant(denied);
				// Follow both native read permission and the DM pair. Neither the log id nor
				// the requesting identity is supplied by the browser.
				const { allowed } = logAccess(self, workspace, principal);
				return self.derive([allowed, givesTo(self, workspace, principal)], ([ok, answers]) => {
					if (ok)
						for (const [thing, row] of Object.entries(answers)) {
							if (row.depth === 0 && row.kind === Log.name && row.ticks.includes("read"))
								return allow({ thing: thing as ThingId });
						}
					return denied;
				});
			},
		},
	);
}
