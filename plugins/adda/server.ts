import {
	and,
	arr,
	defineFacet,
	epochNow,
	eq,
	forbidden,
	int,
	invalid,
	lt,
	method,
	obj,
	queries,
	query,
	str,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { People, thingServer, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { adda, Channel, fields, Log, Post, pageSize, request, Space } from "./contract.ts";

const Rows = adda.table("posts", {
	version: 1,
	columns: { thing: ThingId, ...fields, request: str(), text: str() },
	key: ["thing", "id"],
	indexes: { retry: ["person", "request", "thing", "id"] },
});
const History = adda.local("history", {
	version: 1,
	params: {},
	members: {
		posts: queries(Post, { inChannel: obj({ thing: ThingId }) }),
		append: method(
			obj({ thing: ThingId, request, person: fields.person, name: fields.name, text: fields.text }),
			int(),
		),
		older: method(obj({ thing: ThingId, before: int() }), arr(Post)),
		clear: method(obj({ thing: ThingId })),
	},
});
function post({ id, person, name, text, at }: Post) {
	return { id, person, name, text, at };
}
function newest(thing: ThingId, before?: number) {
	return query(Rows)
		.where((r) => (before === undefined ? eq(r.thing, thing) : and(eq(r.thing, thing), lt(r.id, before))))
		.orderBy((r) => r.id, "desc");
}
export default defineFacet((host) => {
	host.serve(History, (_, self) => {
		const rows = self.table(Rows);
		return {
			posts: self.queries(
				rows,
				{ map: post, reads: ["id", "person", "name", "text", "at"] },
				{ inChannel: ({ thing }: { thing: ThingId }) => newest(thing) },
			),
			append: (args, ctx) =>
				self.tx(async (tx) => {
					const { person, request, thing } = args;
					const retry = query(Rows).where((r) =>
						and(eq(r.person, person), eq(r.request, request), eq(r.thing, thing)),
					);
					const previous = (await tx.page(rows, retry, 1)).items[0];
					if (previous) {
						if (previous.text !== args.text) throw invalid("args", "Request already used");
						return previous.id;
					}
					const id = ((await tx.page(rows, newest(thing), 1)).items[0]?.id ?? 0) + 1;
					tx.put(rows, { ...args, id, at: epochNow() });
					return id;
				}, ctx),
			older: ({ thing, before }, ctx) =>
				self.tx(
					async (tx) => (await tx.page(rows, newest(thing, before), pageSize)).items.map(post).reverse(),
					ctx,
				),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(rows, (r) => eq(r.thing, thing));
					return null;
				}, ctx),
		};
	});
	workspaceServer(host, Space, { making: async () => ({ things: [] }) });
	workspaceServer(host, Channel, {
		making: async () => ({ things: [{ kind: Log, name: "Messages", fixed: true, input: {} }] }),
	});
	thingServer(host, Log, {
		implement: ({ thing, self, caller }) => {
			const history = self.get(History, {});
			const people = self.get(People, {});
			return {
				latest: () =>
					self.derive([self.liveQuery(history.posts.inChannel, { thing }, { first: pageSize })], ([page]) =>
						page.rows.toReversed(),
					),
				older: ({ before }, ctx) => history.older({ thing, before }, ctx),
				send: async ({ request, text }, ctx) => {
					if (caller.kind !== "person") throw forbidden("People only");
					if (!text.trim()) throw invalid("args", "Empty message");
					const author = await people.named({ person: caller.person }, ctx);
					if (!author) throw forbidden("Unknown person");
					return history.append({ thing, request, text, person: caller.person, name: author.name }, ctx);
				},
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(History, {})).clear({ thing }, ctx);
		},
	});
});
