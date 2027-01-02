import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	CallSplitIcon,
	FolderIcon,
	useAction,
	useHeld,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { useCheckout } from "../../vendor/worktree/worktree.tsx";
import { InWorktree } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./picker.module.css";

export function WorktreeControl({ where, focus }: ComposerButtonProps) {
	const place = useWorkspace(where.session === undefined ? where.workspace : undefined, ["info"]);
	if (where.session)
		return <Branch key={`${where.session}:${where.conversation}`} where={where} session={where.session} />;
	if (place.kind !== "ready" || place.held.data.info.kind !== Project.name) return null;
	return <Picker place={where.workspace} focus={focus} key={where.workspace} />;
}

function Branch({ where, session }: { where: ComposerButtonProps["where"]; session: SessionId }) {
	const at = useConversationLocation(session, where.conversation);
	if (at.kind !== "ready" || !at.chosen) return null;
	return <At session={session} location={at.chosen} key={`${at.chosen.machine}:${at.chosen.folder}`} />;
}
function At({ session, location }: { session: SessionId; location: Location }) {
	const { t } = useMessages(messages);
	const activity = useWorkspace(session, ["activity"]);
	const turn = activity.kind === "ready" ? JSON.stringify(activity.held.data.activity.summary) : "";
	const checkout = useCheckout(session, location, turn);
	if (checkout.kind !== "ready" || !checkout.value) return null;
	const { ours, branch } = checkout.value;
	const name = branch ?? t("detached");
	return (
		<span className={styles.branch} title={`${ours ? t("label") : t("checkout")}: ${name}\n${location.folder}`}>
			{ours ? <CallSplitIcon /> : <FolderIcon />}
			<span>{name}</span>
		</span>
	);
}

function Picker({ place, focus }: { place: WorkspaceId; focus: () => void }) {
	const { t } = useMessages(messages);
	const hold = useHeld(InWorktree, { place }, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const plain = held?.plain;
	const { overlap, error } = useAction(held);
	const [refs, setRefs] = useState<readonly string[]>();
	const [selected, setSelected] = useState<string>();
	const from = selected ?? refs?.[0] ?? "";
	useEffect(() => {
		if (!plain) return;
		let open = true;
		void overlap((ctx) => plain.branches({}, ctx)).then((result) => {
			if (open && result.kind === "done") setRefs(result.value);
		});
		return () => {
			open = false;
			void overlap((ctx) => plain.choose({ on: false }, ctx));
		};
	}, [plain, overlap]);
	useEffect(() => {
		if (!plain) return;
		const send = () => void overlap((ctx) => plain.choose({ on: selected !== "" && refs?.length !== 0, from }, ctx));
		send();
		const timer = setInterval(send, 30 * 60_000);
		return () => clearInterval(timer);
	}, [plain, overlap, selected, from, refs]);
	if (error) return <span role="alert">{error}</span>;
	if (!refs?.length) return null;
	const names = new Set(refs);
	const label = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, "");
	return (
		<label className={styles.branch} title={from ? `${t("from")} ${from}` : t("checkout")}>
			{from ? <CallSplitIcon /> : <FolderIcon />}
			<select
				aria-label={t("label")}
				value={from}
				onChange={(e) => {
					setSelected(e.currentTarget.value);
					focus();
				}}
			>
				<optgroup label={t("from")}>
					{refs.map((ref) => (
						<option key={ref} value={ref}>
							{t("from")} {label(ref)}
							{ref.startsWith("refs/heads/") && names.has(`refs/remotes/${label(ref)}`)
								? ` (${t("local")})`
								: ""}
						</option>
					))}
				</optgroup>
				<option value="">{t("checkout")}</option>
			</select>
		</label>
	);
}
