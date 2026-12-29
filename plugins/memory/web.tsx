import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BuildIcon, ErrorLine, thingPage, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { type Entry, type Hit, Library, messages, Page, View } from "./contract.ts";
import { type Filter, Panel } from "./panel.tsx";

const initial = { project: "", query: "", offset: 0 };
function Screen() {
	const hold = useHeld(Library, {}, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const api = held?.plain;
	const { pending, error, run } = useAction(held);
	const [projects, setProjects] = useState<readonly { name: string; id: string }[]>([]);
	const [rows, setRows] = useState<readonly Hit[]>([]);
	const [versions, setVersions] = useState<readonly Entry[]>([]);
	const [filter, setFilter] = useState(initial);
	useEffect(() => {
		if (api)
			void run(async (ctx) => {
				setRows(await api.list(initial, ctx));
				setProjects(await api.projects({}, ctx));
			});
	}, [api, run]);
	if (!api) return <p>{hold.kind === "loading" ? "Opening memory…" : "Only the owner can review memories."}</p>;
	const list = (next: Filter) =>
		void run(async (ctx) => {
			setRows(await api.list(next, ctx));
			setFilter(next);
			setVersions([]);
		});
	const change = (entry: Entry, remove: boolean) =>
		void run(async (ctx) => {
			const { id, revision, summary, details, pinned } = entry;
			if (remove) await api.remove({ id, revision }, ctx);
			else if (entry.archived) await api.restore({ id, revision }, ctx);
			else await api.save({ id, revision, summary, details, pinned }, ctx);
			setVersions(remove ? [] : await api.history({ id }, ctx));
			setRows(await api.list(filter, ctx));
		});
	return (
		<>
			<ErrorLine text={error} />
			<Panel
				projects={projects}
				filter={filter}
				rows={rows}
				versions={versions}
				busy={pending}
				list={list}
				open={(id) => void run(async (ctx) => setVersions(await api.history({ id }, ctx)))}
				restore={(e) => change(e, false)}
				save={(e) => change(e, false)}
				remove={(e) => change(e, true)}
			/>
		</>
	);
}
export default defineFacet((_host, self) => {
	thingPage(self, Page, {
		title: messages.message("title"),
		icon: BuildIcon,
		views: [{ id: View, title: messages.message("title"), area: "main", component: Screen }],
	});
	self.contribute(Translations, messages.translations);
});
