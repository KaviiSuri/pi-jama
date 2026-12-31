// The outside Pull requests plugin on the page (vendor/pulls, whose own web.tsx is left out), for chats alone. In a task the
// board opens the pull request, waits for its checks, sends red ones back and asks for the review: a second line about it
// would only repeat that, and a second watch would wake the agent twice.
import { Text } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import {
	Components,
	componentOf,
	pageHold,
	requestForm,
	useAction,
	useHeld,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	type SidePartProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { Badge } from "../../vendor/pulls/badge.tsx";
import { Chip } from "../../vendor/pulls/chip.tsx";
import { type PullRef, Pulls } from "../../vendor/pulls/contract.ts";
import { PullBadge, PullPane } from "../../vendor/pulls/contract.web.ts";
import { PullsFeed, useSessionPulls } from "../../vendor/pulls/feed.tsx";
import { ComposerReach } from "../../vendor/pulls/hand.tsx";
import { PullGlyph } from "../../vendor/pulls/marks.tsx";
import { messages as outside } from "../../vendor/pulls/messages.ts";
import { Pane } from "../../vendor/pulls/pane.tsx";
import { pullRoute } from "../../vendor/pulls/route.ts";
import { PullChanges } from "../board/contract.web.ts";
import { Task } from "../tasks/contract.ts";
import { Inspect } from "./contract.ts";
import { messages } from "./messages.ts";
import { chatPullsPlugin } from "./plugin.ts";
import { Changes, InspectForm } from "./review.tsx";

/** Whether a session is in a task; `undefined` until it is known. */
function useInTask(session: SessionId | undefined): boolean | undefined {
	const own = useWorkspace(session, ["info"]);
	const parent = own.kind === "ready" && own.held.data.info.present ? own.held.data.info.parent : undefined;
	const above = useWorkspace(parent ?? undefined, ["info"]);
	if (parent === null) return false;
	return above.kind === "ready" ? above.held.data.info.kind === Task.name : undefined;
}

function ChatChip(props: ComposerButtonProps) {
	const { session } = props.where;
	const inTask = useInTask(session);
	if (session === undefined || inTask === undefined) return null;
	return inTask ? <Unwatch session={session} /> : <Chip {...props} />;
}

/** A watch turned on while the chat was no task yet ends: the board wakes its agent from now on. */
function Unwatch({ session }: { session: SessionId }) {
	const hold = useHeld(Pulls, {}, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const run = useRef(overlap);
	run.current = overlap;
	const plain = held?.plain;
	const watched = (useSessionPulls(session)?.pulls ?? []).find((each) => each.watched)?.pull.ref;
	useEffect(() => {
		if (plain !== undefined && watched !== undefined)
			void run.current((ctx) => plain.watch({ session, ref: watched, on: false }, ctx));
	}, [plain, watched, session]);
	return null;
}

function ChatPane(props: SidePartProps<PullRef | undefined>) {
	const { t } = useMessages(messages);
	const inTask = useInTask(props.session);
	if (inTask === undefined) return null;
	return inTask ? <Text>{t("inTask")}</Text> : <Pane {...props} />;
}

export default defineFacet((_host, self) => {
	pageHold(self, PullsFeed);
	requestForm(self, Inspect, InspectForm);
	self.contribute(Components, [componentOf(PullBadge, Badge), componentOf(PullChanges, Changes)]);
	self.contribute(SessionParts, [
		sidePart({
			token: PullPane,
			title: outside.message("title"),
			icon: PullGlyph,
			component: ChatPane,
			route: pullRoute,
			tabTitle: (ref) => (ref === undefined ? undefined : `#${ref.number}`),
		}),
	]);
	composerPart(self, { slot: "footer", part: chatPullsPlugin.id("chip"), component: ChatChip });
	composerPart(self, { slot: "below", part: chatPullsPlugin.id("reach"), component: ComposerReach });
	self.contribute(Translations, [...messages.translations, ...outside.translations]);
});
