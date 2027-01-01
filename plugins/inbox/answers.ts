// Brings answers back to who asked. A question is written down when it is raised and forgotten once its answer is in the
// conversation, so one answered while the server was down gets there after the restart.
import {
	allow,
	arr,
	constant,
	contribute,
	deny,
	eq,
	type FacetHost,
	json,
	method,
	nullable,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type RequestId,
	reportError,
	SessionId,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { AskDesk, Origin, QuestionOrigin, Voice } from "./own.ts";
import { inboxPlugin } from "./plugin.ts";

const Asked = obj({ request: str<RequestId>(), session: SessionId, question: str() });
const Asks = inboxPlugin.table("asks", {
	version: 1,
	columns: { request: str<RequestId>(), session: SessionId, question: str() },
	key: ["request"],
});
const Origins = inboxPlugin.table("origins", {
	version: 1,
	columns: { request: str<RequestId>(), session: SessionId, origin: json(Origin, { version: 1 }) },
	key: ["request"],
	indexes: { by_session: ["session"] },
});
const AskStore = inboxPlugin.local("asks-store", {
	version: 1,
	params: {},
	members: {
		list: method(obj({ session: SessionId }), arr(str<RequestId>())),
		read: method(obj({ request: str<RequestId>() }), nullable(Origin)),
		open: queries(Asked, { all: obj({}) }),
		put: method(obj({ request: str<RequestId>(), session: SessionId, question: str(), origin: Origin })),
		drop: method(obj({ request: str<RequestId>() })),
	},
});

/** How long a delivery that failed waits before it is tried again. */
const AGAIN_MS = 10_000;

export function serveAnswers(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(QuestionOrigin, (_, self) => {
		const store = self.get(AskStore, {});
		return { read: (args, ctx) => store.read(args, ctx), list: (args, ctx) => store.list(args, ctx) };
	});
	host.serve(AskStore, (_params, self) => {
		const rows = self.table(Asks);
		const origins = self.table(Origins);
		return {
			list: ({ session }, ctx) =>
				self.tx(
					async (tx) =>
						(
							await tx.page(
								origins,
								query(Origins).where((r) => eq(r.session, session)),
								100,
							)
						).items.map((row) => row.request),
					ctx,
				),
			read: (key, ctx) => self.tx(async (tx) => (await tx.get(origins, key))?.origin ?? null, ctx),
			open: self.queries(
				rows,
				{ map: (row) => row, reads: ["request", "session", "question"] },
				{ all: (_args: Record<string, never>) => query(Asks) },
			),
			put: ({ origin, ...row }, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, row);
					tx.put(origins, { request: row.request, session: row.session, origin });
					return null;
				}, ctx),
			drop: ({ request }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(rows, { request });
					tx.delete(origins, { request });
					return null;
				}, ctx),
		};
	});
	host.serve(
		AskDesk,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(AskStore, {});
			return {
				follow: ({ request, question, ...origin }, ctx) =>
					store.put({ request, question, session, origin: { session, ...origin } }, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("inbox: the asking session only"),
				),
		},
	);
	contribute(host, inboxPlugin.id("answers"), (self) => {
		const store = self.get(AskStore, {});
		const runtime = self.registry(ServerRuntime);
		const open = self.liveQuery(store.open.all, {}, { first: 1_000 });
		self.onLive(async (life) => {
			const followed = new Set<RequestId>();
			const follow = async ({ request, session, question }: (typeof open.value.rows)[number]) => {
				for (;;) {
					try {
						await runtime.value.host.root(async (root) => {
							const ref = await root.get(RequestOutcomeOf, { request });
							const outcome = await until(ref.outcome, (now) => now.kind !== "open", root);
							if (outcome.kind === "resolved" || outcome.kind === "declined") {
								const said =
									outcome.kind === "declined"
										? `Declined your question “${question}”${outcome.why ? `: ${outcome.why}` : ". Decide yourself, or leave it."}`
										: `Answer to “${question}”: ${(outcome.result as { text: string }).text}`;
								const who =
									outcome.kind === "declined"
										? { person: outcome.by, name: outcome.name ?? "Someone" }
										: { person: outcome.answers[0]!.person, name: outcome.answers[0]!.name ?? "Someone" };
								const voice = await root.get(Voice, { session });
								const origin = await (await root.get(QuestionOrigin, {})).read({ request }, root);
								await voice.say(
									{
										...(origin ? { conversation: origin.conversation } : {}),
										author: { kind: "person", ...who },
										text: said,
										id: `answer:${request}`,
									},
									root,
								);
							}
							await store.drop({ request }, root);
						}, life);
						return;
					} catch (error) {
						if (life.abortSignal?.aborted === true) return;
						reportError("inbox: bringing an answer back", error, life);
						await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
					}
				}
			};
			for (;;) {
				const now = open.value;
				for (const row of now.rows) {
					if (followed.has(row.request)) continue;
					followed.add(row.request);
					void follow(row);
				}
				await until(open, (next) => next !== now, life);
			}
		});
	});
}
