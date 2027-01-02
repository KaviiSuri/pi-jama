import { Button, Modal } from "@earendil-works/elanor-react";
import { defineFacet, PI_WORKSPACE, RolePlaces, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SmartToyIcon, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { AskBot, type AskProps } from "../adda/ask.ts";
import type { Post } from "../adda/contract.ts";
import { Bot } from "../bots/contract.ts";
import { Access } from "./contract.ts";
import { prompt, tag } from "./identity.ts";
import s from "./invite.module.css";

export default defineFacet((_, self) => self.contribute(AskBot, Invite));
type Choice = { bot: WorkspaceId; name: string; hint: string };
function Invite(props: AskProps) {
	const { roots, name, close } = props;
	const [root, choose] = useState<Post | undefined>(() => (roots.length === 1 ? roots[0] : undefined));
	const [bot, pick] = useState<Choice>();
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
						<h2>Ask a bot</h2>
						{root && bot ? (
							<Review {...props} root={root} choice={bot} back={() => pick(undefined)} />
						) : (
							<>
								<p>
									{root
										? "Choose a bot for this thread"
										: roots.length
											? "Choose a posted message"
											: "Post a message first"}{" "}
									in #{name}. Your draft stays here.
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
function Choices({ thing, root, pick }: AskProps & { root: Post; pick: (bot: Choice) => void }) {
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
	bot,
	name,
	home,
	thing,
	root,
	pick,
}: {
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
function Review({
	choice,
	root,
	thing,
	channel,
	name,
	close,
	answered,
	back,
}: AskProps & { choice: Choice; root: Post; back: () => void }) {
	const access = useHeld(Access, { bot: choice.bot }, []);
	const invite = useAction(),
		send = useAction(),
		revoke = useAction();
	const [ticket, set] = useState<{ grant: string }>();
	const api = access.kind === "ready" ? access.held.plain : undefined;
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
				can post one public reply in #{name}. Only the original message goes to its model, not replies or your
				draft. No tools or private instructions.
			</p>
			<div className={s.preview}>
				<strong>What Adda will send</strong>
				<pre>{prompt(choice.name, root.text)}</pre>
			</div>
			<output>
				{send.pending
					? "Waiting for a reply. Revoking cannot recall a message already sent."
					: ticket
						? send.error
							? "Delivery uncertain. Revoke to prevent a pending reply."
							: "Invited for five minutes. Nothing sent yet."
						: "Inviting does not send the message."}
			</output>
			<ErrorLine text={access.kind === "failed" ? access.error : revoke.error || send.error || invite.error} />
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
							disabled={!api || invite.pending}
							onClick={async () => {
								if (!api) return;
								const result = await invite.run((ctx) =>
									api.grant({ channel, thing, root: root.id, name: choice.name }, ctx),
								);
								if (result.kind === "done") set(result.value);
							}}
						>
							Invite once
						</Button>
					</>
				) : (
					<>
						{(revoke.error || !api) && (
							<Button hierarchy="tertiary" onClick={close}>
								Close
							</Button>
						)}
						<Button hierarchy="secondary" disabled={revoke.pending || !api} onClick={revokeNow}>
							Revoke
						</Button>
						<Button
							disabled={!api || send.pending || revoke.pending || !!send.error}
							onClick={async () => {
								if (!api) return;
								const result = await send.run((ctx) => api.invoke(ticket, ctx));
								if (result.kind === "done") answered(root);
							}}
						>
							<span className={s.clip}>Send to @{choice.name}</span>
						</Button>
					</>
				)}
			</footer>
		</>
	);
}
