// The box, to look at: one row for each thing agents complained about, with what they said and the chats to look into.
import { Button, Heading } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import styles from "./complaints.module.css";
import { Box, type Complaint, type Group, groupsOf, keyOf } from "./contract.ts";
import { messages } from "./messages.ts";

/** At the end of the sidebar's row: how many things are complained about. */
export function OpenCount() {
	const { t } = useMessages(messages);
	const hold = useHeld(Box, {}, ["open"]);
	const count = hold.kind === "ready" ? groupsOf(hold.held.data.open).length : 0;
	return count === 0 ? null : (
		<span data-complaints-count="" title={t("count", count)}>
			{count}
		</span>
	);
}

export function ComplaintsScreen() {
	const { t } = useMessages(messages);
	const hold = useHeld(Box, {}, ["open", "fixed"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const [past, setPast] = useState(false);
	if (held === undefined) return null;
	const { open, fixed } = held.data;
	const once = new Set(fixed.map((each) => keyOf(each.about)));
	const groups = groupsOf(past ? fixed : open);
	return (
		<div className={styles.page} data-complaints="">
			<header className={styles.head}>
				<Heading className={styles.title} level={1} size={3}>
					{t("complaints")}
				</Heading>
				<fieldset className={styles.switch}>
					{[false, true].map((each) => (
						<Button
							aria-pressed={past === each}
							hierarchy="tertiary"
							key={String(each)}
							onClick={() => setPast(each)}
						>
							{t(each ? "fixed" : "open")}
						</Button>
					))}
				</fieldset>
			</header>
			<p className={styles.quiet}>{t("intro")}</p>
			<ErrorLine text={action.error} />
			{groups.length === 0 ? <p>{t(past ? "noneFixed" : "none")}</p> : null}
			<ul className={styles.groups}>
				{groups.map((group) => (
					<GroupRow
						act={
							<Button
								disabled={action.pending}
								hierarchy="secondary"
								onClick={() =>
									void action.run((ctx) =>
										past
											? held.plain.reopen({ about: group.about }, ctx)
											: held.plain.fix({ about: group.about, seen: group.complaints[0]!.id }, ctx),
									)
								}
							>
								{t(past ? "reopen" : "fix")}
							</Button>
						}
						cameBack={!past && once.has(group.key)}
						group={group}
						key={group.key}
					/>
				))}
			</ul>
		</div>
	);
}

function GroupRow({ group, cameBack, act }: { group: Group; cameBack: boolean; act: React.ReactNode }) {
	const { t } = useMessages(messages);
	const [newest, ...earlier] = group.complaints;
	return (
		<li data-complaint={group.key}>
			<div className={styles.head}>
				<h2 className={styles.about}>{group.about}</h2>
				{act}
			</div>
			<p className={styles.quiet}>
				<span className={group.worst === "blocked" ? styles.warn : undefined}>{t(group.worst)}</span>
				{" · "}
				{t("times", group.complaints.length, group.chats)}
				{cameBack ? <span className={styles.warn}> · {t("cameBack")}</span> : null}
			</p>
			<Said complaint={newest!} />
			{earlier.length === 0 ? null : (
				<details className={styles.earlier}>
					<summary>{t("earlier", earlier.length)}</summary>
					{earlier.map((each) => (
						<Said complaint={each} key={each.id} />
					))}
				</details>
			)}
		</li>
	);
}

function Said({ complaint }: { complaint: Complaint }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { problem, idea, session, chat, place, at } = complaint;
	return (
		<div className={styles.said}>
			<p>{problem}</p>
			{idea === "" ? null : <p>{t("idea", idea)}</p>}
			<p className={styles.quiet}>
				<button
					className={styles.chat}
					onClick={() => links.open({ kind: "workspace", workspace: session })}
					type="button"
				>
					{chat === "" ? t("untitled") : chat}
				</button>
				{place === "" ? null : ` · ${place}`}
				{" · "}
				<TimeAgo at={at} />
			</p>
		</div>
	);
}
