import { Button, Modal } from "@earendil-works/elanor-react";
import { defineFacet, PI_WORKSPACE, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SmartToyIcon, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { AskBot, type AskProps } from "../adda/ask.ts";
import type { Post } from "../adda/contract.ts";
import { type PrivateSelection, selectionLimit } from "../adda/private-selection.ts";
import { Bot } from "../bots/contract.ts";
import { Access } from "./contract.ts";
import type { Delivery } from "./delivery.ts";
import { continuationPrompt, privatePrompt, prompt, tag } from "./identity.ts";
import s from "./invite.module.css";
import { type Cursor, Watch } from "./watch.ts";

export default defineFacet((_, self) => self.contribute(AskBot, Invite));
type Choice = { bot: WorkspaceId; name: string; hint: string };
function Invite(props: AskProps) {
	const { roots, name, close, peer, continuation } = props;
	const [root, choose] = useState<Post | undefined>(() => (roots.length === 1 ? roots[0] : undefined));
	const [bot, pick] = useState<Choice>();
	const [selection, select] = useState<PrivateSelection>();
	return (
		<Modal.Root
			open
			onOpenChange={(open) => {
				if (!open && !bot) close();
			}}
		>
			<Modal.Portal>
				<Modal.Backdrop variant="blur" />
				<Modal.Viewport>
					<Modal.Popup className={s.popup} aria-label="Ask a bot">
						<h2>{continuation ? (continuation.kind === "follow" ? "Follow up" : "Hand off") : "Ask a bot"}</h2>
						{root && bot && peer && !selection ? (
							<ChooseMessages
								{...props}
								peer={peer}
								root={root}
								choice={bot}
								next={select}
								back={() => pick(undefined)}
							/>
						) : root && bot ? (
							<Review
								{...props}
								root={root}
								choice={bot}
								selection={selection}
								back={() => (selection ? select(undefined) : pick(undefined))}
							/>
						) : (
							<>
								<p>
									{continuation
										? continuation.kind === "follow"
											? `Resume @${continuation.name}`
											: `Choose another bot to take over from @${continuation.name}`
										: root
											? "Choose a bot for this thread"
											: roots.length
												? "Choose a posted message"
												: "Post a message first"}{" "}
									in {peer ? `your DM with ${name}` : `#${name}`}.{" "}
									{peer ? "No messages selected." : "Your draft stays here."}
								</p>
								{root ? (
									<Choices {...props} root={root} pick={pick} />
								) : (
									<div className={s.list}>
										{roots.toReversed().map((post) => (
											<Button key={post.id} hierarchy="tertiary" onClick={() => choose(post)}>
												<span className={s.clip}>
													{post.name}: {post.text}
												</span>
											</Button>
										))}
									</div>
								)}
								<footer>
									{root && roots.length > 1 && (
										<Button hierarchy="tertiary" onClick={() => choose(undefined)}>
											Back
										</Button>
									)}
									<Button hierarchy="secondary" onClick={close}>
										Cancel
									</Button>
								</footer>
							</>
						)}
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
const filter = { under: PI_WORKSPACE, kind: Bot.name, containers: false, makes: "", activity: false };
function Choices({ thing, root, pick, continuation }: AskProps & { root: Post; pick: (bot: Choice) => void }) {
	// Only open the owner's existing native places after an explicit request.
	const places = useHeld(RolePlaces, filter, ["list"]);
	if (places.kind === "failed") return <ErrorLine text={places.error} />;
	if (places.kind !== "ready") return <p>{places.kind === "loading" ? "Loading bots…" : "Bots unavailable"}</p>;
	const rows = places.held.data.list.rows;
	if (!rows.length) return <p>No bots available. Create one in Bots first.</p>;
	return (
		<div className={s.list}>
			{rows.map((row) => (
				<Option
					continuation={continuation}
					key={row.workspace}
					bot={row.workspace}
					name={row.name}
					home={row.path.at(-2)?.name}
					thing={thing}
					root={root.id}
					pick={pick}
				/>
			))}
		</div>
	);
}
function Option({
	continuation,
	bot,
	name,
	home,
	thing,
	root,
	pick,
}: {
	continuation?: AskProps["continuation"];
	bot: WorkspaceId;
	name: string;
	home: string | undefined;
	thing: AskProps["thing"];
	root: number;
	pick: (choice: Choice) => void;
}) {
	const [hint, set] = useState<string>();
	useEffect(() => {
		let active = true;
		tag(thing, root, bot).then(
			(value) => {
				if (active) set(value);
			},
			() => {
				if (active) set("");
			},
		);
		return () => {
			active = false;
		};
	}, [thing, root, bot]);
	// The tag filters choices for display only. The server compares actual workspace IDs.
	if (continuation && hint && (continuation.kind === "follow") !== continuation.name.endsWith(` · ${hint}`))
		return null;
	return (
		<Button
			iconStart={<SmartToyIcon />}
			hierarchy="tertiary"
			disabled={!hint}
			onClick={() => hint && pick({ bot, name, hint })}
		>
			<span className={s.clip}>
				@{name}
				{home && ` · ${home}`}
			</span>{" "}
			· {hint ?? "…"}
			{hint === "" && "Unavailable"}
		</Button>
	);
}
function ChooseMessages({
	root,
	replies = [],
	peer,
	choice,
	next,
	back,
	close,
}: AskProps & {
	root: Post;
	peer: PrivateSelection["peer"];
	choice: Choice;
	next: (selection: PrivateSelection) => void;
	back: () => void;
}) {
	const [items, set] = useState<PrivateSelection["items"]>([]);
	const options = [
		{ reply: 0, text: root.text, name: root.name, revision: root.revision ?? 0 },
		...replies.flatMap((r) =>
			r.root === root.id && !r.deleted && !("bot" in r)
				? [{ reply: r.id, text: r.text, name: r.name, revision: r.revision ?? 0 }]
				: [],
		),
	];
	return (
		<>
			<p>
				Choose up to {selectionLimit} messages from this thread for @{choice.name}. Nothing else, including your
				draft, goes to the model.
			</p>
			<div className={s.list}>
				{options.map(({ reply, text, name, revision }) => {
					const selected = items.some((i) => i.reply === reply);
					return (
						<label key={reply} className={s.option}>
							<input
								type="checkbox"
								checked={selected}
								disabled={!selected && items.length >= selectionLimit}
								onChange={() =>
									set(
										selected
											? items.filter((i) => i.reply !== reply)
											: [...items, { reply, text, revision }].sort((a, b) => a.reply - b.reply),
									)
								}
							/>
							<span>
								<strong>
									{name}
									{!reply && " · Original message"}
								</strong>
								<br />
								{text}
							</span>
						</label>
					);
				})}
			</div>
			<footer>
				<Button hierarchy="tertiary" onClick={back}>
					Back
				</Button>
				<Button hierarchy="secondary" onClick={close}>
					Cancel
				</Button>
				<Button disabled={!items.length} onClick={() => next({ peer, items, revision: root.revision ?? 0 })}>
					Review ({items.length})
				</Button>
			</footer>
		</>
	);
}
type ReviewProps = AskProps & { choice: Choice; selection?: PrivateSelection; root: Post; back: () => void };
function Review(props: ReviewProps) {
	if (props.continuation?.kind === "follow") return <Watched {...props} continuation={props.continuation} />;
	return <Confirm {...props} />;
}
function Watched(props: ReviewProps & { continuation: NonNullable<AskProps["continuation"]> }) {
	const { channel, thing, root, choice, continuation } = props;
	const watch = useHeld(Watch, { channel, thing, root: root.id, bot: choice.bot }, ["current"]);
	const toggle = useAction();
	if (watch.kind !== "ready")
		return (
			<>
				<p>{watch.kind === "failed" ? watch.error : "Checking thread watch…"}</p>
				<Button hierarchy="secondary" onClick={props.close}>
					Close
				</Button>
			</>
		);
	const cursor = watch.held.data.current[0];
	const api = watch.held.plain;
	return (
		<Confirm
			key={cursor?.generation ?? "off"}
			{...props}
			marker={{
				cursor,
				pending: toggle.pending,
				control: (
					<>
						<Button
							disabled={toggle.pending}
							hierarchy="secondary"
							onClick={() =>
								toggle.run((ctx) =>
									cursor
										? api.stop({ generation: cursor.generation }, ctx)
										: api.start({ name: choice.name, continuation }, ctx),
								)
							}
						>
							{cursor ? "Unwatch thread" : "Watch thread"}
						</Button>
						<ErrorLine text={toggle.error} />
					</>
				),
			}}
		/>
	);
}
function Confirm({
	marker,
	continuation,
	replies,
	selection,
	choice,
	root,
	thing,
	channel,
	name,
	close,
	answered,
	back,
}: ReviewProps & { marker?: { cursor: Cursor | undefined; pending: boolean; control: React.ReactNode } }) {
	const access = useHeld(Access, { bot: choice.bot }, []);
	const invite = useAction(),
		send = useAction(),
		revoke = useAction();
	const [ticket, set] = useState<{ grant: string }>();
	const [delivery, show] = useState<Delivery>();
	const inspect = useAction();
	const [question, choose] = useState<{ reply: number; text: string; revision: number }>();
	const replay = continuation ? { ...continuation, ...(question ? { question } : {}) } : undefined;
	const questions = continuation
		? replies?.filter(
				(r) =>
					r.root === root.id &&
					!r.deleted &&
					r.id > continuation.reply &&
					r.position > (marker?.cursor?.after ?? 0) &&
					!("bot" in r),
			)
		: undefined;
	const api = access.kind === "ready" ? access.held.plain : undefined;
	const check = async (current: { grant: string }) => {
		if (!api) return;
		const result = await inspect.run((ctx) => api.status(current, ctx));
		show(result.kind === "done" ? result.value : undefined);
	};
	const act = async () => {
		if (!api || !ticket) return;
		if (!delivery || delivery === "sending") return check(ticket);
		if (delivery === "renew") {
			const result = await revoke.run((ctx) => api.revoke(ticket, ctx));
			if (result.kind === "done") {
				set(undefined);
				show(undefined);
			}
			return;
		}
		const result = await send.run(async (ctx) => {
			if (delivery === "ready") await api.invoke(ticket, ctx);
			if (delivery === "post") await api.retryPost(ticket, ctx);
			if (delivery === "again") await api.resend(ticket, ctx);
			return api.acknowledge(ticket, ctx);
		});
		if (result.kind === "done") answered(root);
		else await check(ticket);
	};
	const action: Record<Delivery, [string, string]> = {
		ready: [`Send to @${choice.name}`, "Invited for five minutes. Nothing sent yet."],
		sending: ["Check delivery", "A send is in progress. Check again before retrying."],
		post: [
			"Retry posting",
			"The bot answered, but the reply wasn’t posted. Retry posting without contacting the model again.",
		],
		renew: ["Review again", "No reply was posted. A new model request needs a new invitation."],
		again: [
			"Send to model again",
			"An earlier attempt has no posted reply or saved answer. This will send the preview to the model again.",
		],
		posted: ["View reply", "Already posted. No new request or reply is needed."],
	};
	const [label, message] = delivery
		? action[delivery]
		: ["Check delivery", "Delivery unknown. Check again or reopen this exact preview and invite once to recover."];
	const revokeNow = async () => {
		if (!api || !ticket) return;
		const result = await revoke.run((ctx) => api.revoke(ticket, ctx));
		if (result.kind === "done") close();
	};
	return (
		<>
			<p>
				<strong>
					@{choice.name} · {choice.hint}
				</strong>{" "}
				{continuation ? (
					<>
						will post one public reply in #{name}. The provider gets only the preview below, not prior chats or
						your draft.
					</>
				) : selection ? (
					<>
						will reply once in this thread. You and <strong>{name}</strong> will see the answer.
					</>
				) : (
					<>
						can post one public reply in #{name}. Only the original message goes to its model, not replies or your
						draft. No tools or private instructions.
					</>
				)}
			</p>
			{selection && (
				<p>
					Sending shares the text below with the model provider, which may retain it. Adda uses a new private bot
					chat and tries to remove it afterward. Only DM members may have access at send time. An interrupted chat
					may remain in Pi. No follow-up access.
				</p>
			)}
			{marker && !ticket && (
				<div className={s.watch}>
					<span>
						{marker.cursor
							? `Watching for @${choice.name}. New human replies loaded: ${questions?.length ?? 0}.`
							: "Mark this point to pick later human replies for this bot."}{" "}
						Nothing sends automatically.
					</span>
					{!invite.pending && marker.control}
				</div>
			)}
			{!!questions?.length && (
				<label>
					{marker?.cursor ? "Include a human reply since watching" : "Include a later human reply"}
					<select
						className={s.question}
						disabled={invite.pending || !!ticket}
						value={question?.reply ?? 0}
						onChange={(e) => {
							const row = questions.find((r) => r.id === Number(e.target.value));
							choose(row ? { reply: row.id, text: row.text, revision: row.revision ?? 0 } : undefined);
						}}
					>
						<option value={0}>None</option>
						{questions.map((r) => (
							<option key={r.id} value={r.id}>
								{r.name}: {r.text}
							</option>
						))}
					</select>
				</label>
			)}
			<div className={s.preview}>
				<strong>What Adda will send</strong>
				<pre>
					{replay
						? continuationPrompt(choice.name, replay)
						: selection
							? privatePrompt(choice.name, selection)
							: prompt(choice.name, root.text)}
				</pre>
			</div>
			<output>
				{send.pending
					? "Checking delivery. Revoking cannot recall a message already sent."
					: inspect.pending
						? "Checking delivery…"
						: ticket
							? message
							: "Inviting does not send the message."}
			</output>
			<ErrorLine text={access.kind === "failed" ? access.error : revoke.error || inspect.error || invite.error} />
			<footer>
				{!ticket ? (
					<>
						<Button hierarchy="tertiary" disabled={invite.pending} onClick={back}>
							Back
						</Button>
						<Button hierarchy="secondary" disabled={invite.pending} onClick={close}>
							Cancel
						</Button>
						<Button
							disabled={!api || invite.pending || marker?.pending}
							onClick={async () => {
								if (!api) return;
								const result = await invite.run((ctx) =>
									api.grant(
										{
											channel,
											thing,
											root: root.id,
											name: choice.name,
											revision: root.revision ?? 0,
											...(replay ? { continuation: replay } : {}),
											...(marker?.cursor ? { watch: marker.cursor.generation } : {}),
											...(selection ? { selection } : {}),
										},
										ctx,
									),
								);
								if (result.kind === "done") {
									set(result.value);
									await check(result.value);
								}
							}}
						>
							Invite once
						</Button>
					</>
				) : (
					<>
						{(revoke.error || !api || !delivery) && (
							<Button hierarchy="tertiary" onClick={close}>
								Close
							</Button>
						)}
						{delivery !== "posted" && (
							<Button hierarchy="secondary" disabled={revoke.pending || !api} onClick={revokeNow}>
								Revoke
							</Button>
						)}
						<Button disabled={!api || send.pending || inspect.pending || revoke.pending} onClick={act}>
							<span className={s.clip}>{label}</span>
						</Button>
					</>
				)}
			</footer>
		</>
	);
}
