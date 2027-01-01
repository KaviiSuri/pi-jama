import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon, ErrorLine, KeyIcon, thingPage, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { DetailSections } from "../bots/external.ts";
import { Connection, Manage, messages } from "./contract.ts";
import styles from "./telegram.module.css";

export default defineFacet((_, self) => {
	self.contribute(DetailSections, TelegramSection);
	self.contribute(Translations, messages.translations);
	thingPage(self, Connection, {
		title: messages.message("title"),
		icon: KeyIcon,
		views: [],
		configuration: true,
		settings: { component: TelegramSection },
	});
});
function TelegramSection({ workspace }: { workspace: WorkspaceId }) {
	const me = useMe();
	return me?.kind === "person" && me.owner ? <Connections workspace={workspace} /> : null;
}
function Connections({ workspace }: { workspace: WorkspaceId }) {
	const hold = useHeld(Manage, { workspace }, ["connections"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const [adding, setAdding] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	if (!held) return hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null;
	return (
		<section className={styles.telegram}>
			<header>
				<h2>Telegram</h2>
				{!adding && (
					<Button density="compact" hierarchy="tertiary" iconStart={<AddIcon />} onClick={() => setAdding(true)}>
						Connect bot
					</Button>
				)}
			</header>
			<p>
				Private messages only. The paired account can use this bot’s tools and files as you, the Pi owner. Pair only
				your own account.
			</p>
			{adding && (
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						const field = input.current;
						if (!field) return;
						const token = field.value.trim();
						field.value = "";
						const result = await action.run((ctx) => held.plain.connect({ token }, ctx));
						if (result.kind === "done") setAdding(false);
					}}
				>
					<label>
						Bot token from @BotFather
						<input
							ref={input}
							required
							type="password"
							data-sensitive=""
							autoComplete="off"
							placeholder="Paste token"
						/>
					</label>
					<p>Pi stores this in its vault. Use a dedicated Telegram bot with no webhook or other poller.</p>
					<div className={styles.actions}>
						<Button type="submit" density="compact" disabled={action.pending}>
							Verify token
						</Button>
						<Button type="button" density="compact" hierarchy="tertiary" onClick={() => setAdding(false)}>
							Cancel
						</Button>
					</div>
				</form>
			)}
			{held.data.connections.map(({ thing, mode, code, user, version, bot, expires, relay }) => {
				const button = (
					label: string,
					change: "approve" | "reset" | "pause" | "retry" | "disconnect" | "enableInbox" | "disableInbox",
				) => (
					<Button
						density="compact"
						hierarchy={change === "approve" ? "primary" : "tertiary"}
						disabled={action.pending}
						onClick={() => void action.run((ctx) => held.plain.change({ thing, version, action: change }, ctx))}
					>
						{label}
					</Button>
				);
				const state = {
					pair: "Awaiting message",
					approve: "Check your account",
					active: "Connected",
					paused: "Paused",
					error: "Stopped",
				}[mode];
				return (
					<div key={thing} className={styles.account}>
						<strong>
							Bot {bot} · {state}
						</strong>
						{user && <p>Telegram user ID: {user}</p>}
						{mode === "pair" && (
							<>
								<p>
									Send this command in a private message to your bot before{" "}
									{new Date(expires).toLocaleTimeString()}. Then return here to approve.
								</p>
								<code data-sensitive="">{`/start ${code}`}</code>
							</>
						)}
						{mode === "approve" && (
							<p>Approve only if you just sent the command from this account. Otherwise, reset pairing.</p>
						)}
						{mode === "error" && (
							<p>
								Check the token, vault and network, then retry. If a reply failed, read it in Chat history. Pi
								won’t resend it.
							</p>
						)}
						{mode === "active" && (
							<p>
								Send /new to start a fresh chat. Disconnect removes the token from Pi. To revoke it on Telegram,
								use @BotFather.
							</p>
						)}
						{(mode === "active" || relay) && (
							<div className={styles.relay}>
								<strong>Inbox replies · {relay ? "On" : "Off"}</strong>
								<p>
									Telegram user {user} {relay ? "can" : "will be able to"} see this chat’s new questions and
									answer as you. Telegram bot chats aren’t end-to-end encrypted. Permissions and secrets stay
									in Pi.
								</p>
								{relay
									? button("Turn off Inbox replies", "disableInbox")
									: button("Allow replies as me", "enableInbox")}
							</div>
						)}
						<div className={styles.actions}>
							{mode === "approve" && button("Approve my account", "approve")}
							{mode === "active" && button("Pause", "pause")}
							{(mode === "paused" || mode === "error") &&
								button(mode === "paused" ? "Resume" : "Retry", "retry")}
							{button("Reset pairing", "reset")}
							{button("Disconnect", "disconnect")}
						</div>
					</div>
				);
			})}
			{action.error && (
				<ErrorLine text="Could not update Telegram. Check the token and existing connections, then try again." />
			)}
		</section>
	);
}
