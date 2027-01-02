import {
	allow,
	constant,
	deny,
	eq,
	type FacetHost,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	Request,
	type RequestId,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Explanation, PublishExplanation } from "./own.ts";
import { inboxPlugin } from "./plugin.ts";

// One private clarification per reader and request. A retry supersedes the prior token.
const fields = {
	request: str<RequestId>(),
	person: PersonId,
	session: SessionId,
	conversation: str<ConversationKey>(),
	token: str(),
	text: str(),
};
const rows = inboxPlugin.table("explanations", {
	version: 1,
	columns: fields,
	key: ["request", "person"],
	indexes: { token: ["token"] },
});
const key = obj({ request: fields.request, person: PersonId });
const Store = inboxPlugin.local("explanation-store", {
	version: 1,
	params: {},
	members: {
		one: queries(obj(fields), { of: key }),
		begin: method(obj(fields)),
		publish: method(obj({ token: str(), session: SessionId, conversation: str<ConversationKey>(), text: str() })),
	},
});
export function serveExplanations(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_, self) => {
		const table = self.table(rows);
		return {
			one: self.queries(
				table,
				{ reads: ["request", "person", "session", "conversation", "token", "text"], map: (r) => r },
				{
					of: ({ request, person }) =>
						query(rows)
							.where((r) => eq(r.request, request))
							.where((r) => eq(r.person, person)),
				},
			),
			begin: (row, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.page(
						table,
						query(rows).where((r) => eq(r.token, row.token)),
						1,
					);
					if (existing.items.length) throw new Error("Clarification already requested");
					tx.put(table, row);
					return null;
				}, ctx),
			publish: ({ session, conversation, token, text }, ctx) =>
				self.tx(async (tx) => {
					const [row] = (
						await tx.page(
							table,
							query(rows).where((r) => eq(r.token, token)),
							1,
						)
					).items;
					if (!row || row.session !== session || row.conversation !== conversation || row.text || !text.trim())
						throw new Error("No matching pending clarification");
					tx.put(table, { ...row, text: text.trim() });
					return null;
				}, ctx),
		};
	});
	host.serve(
		Explanation,
		({ request }, principal, _, self) => {
			if (principal.kind !== "person") throw new Error("Person only");
			const store = self.get(Store, {}),
				runtime = self.registry(ServerRuntime);
			const current = self.liveQuery(store.one.of, { request, person: principal.person }, { first: 1 });
			return {
				revision: self.derive([current], ([now]) => {
					const row = now.rows[0];
					return row ? row.token + (row.text ? "!" : "") : "";
				}),
				access: ({ token }, ctx) =>
					runtime.value.host.root(
						async (reader) => {
							const view = await (await reader.get(Request, { request })).read!({}, reader);
							if (!view?.conversation || !view.available || view.outcome)
								throw new Error("Request no longer available");
							const { session, key } = view.conversation;
							if (token) {
								await store.begin(
									{
										request,
										person: principal.person,
										session,
										conversation: key as ConversationKey,
										token,
										text: "",
									},
									ctx,
								);
								return { text: "" };
							}
							const row = current.value.rows[0];
							return { text: row?.session === session && row.conversation === key ? row.text : "" };
						},
						ctx,
						{ principal },
					),
			};
		},
		{ admit: (_, p) => constant(p.kind === "person" ? allow({}) : deny("Person only")) },
	);
	host.serve(
		PublishExplanation,
		({ session }, _, __, self) => {
			const store = self.get(Store, {});
			return { publish: (args, ctx) => store.publish({ ...args, session }, ctx) };
		},
		{
			admit: ({ session }, p) =>
				constant(p.kind === "worker" && p.session === session ? allow({}) : deny("Asking session only")),
		},
	);
}
