import { Composer, type ComposerValue, IconButton } from "@earendil-works/elanor-react";
import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMe, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useContext, useRef, useState } from "react";
import { AskBot, type AskProps } from "./ask.ts";
import type { Post, Reply } from "./contract.ts";
import { type Draft, limit, type Mention } from "./mention.ts";
import { MentionButton, MentionScope, type PersonChip, PersonPicker } from "./mention-picker.tsx";
import s from "./message-composer.module.css";

export function MessageText({ text, mentions = [] }: { text: string; mentions?: readonly Mention[] }) {
	let offset = 0;
	const parts = mentions.map(({ person, name, start }) => {
		const prefix = text.slice(offset, start);
		offset = start + name.length + 1;
		return (
			<Fragment key={start}>
				{prefix}
				<span className={s.mention} title={person}>
					@{name}
				</span>
			</Fragment>
		);
	});
	return (
		<>
			{parts}
			{text.slice(offset)}
		</>
	);
}
function serialize(value: ComposerValue<PersonChip>) {
	let text = "";
	const mentions: Mention[] = [];
	for (const part of value) {
		if (typeof part === "string") text += part;
		else {
			mentions.push({ person: part.person, name: part.name, start: text.length });
			text += part.label;
		}
	}
	return { text, ...(mentions.length ? { mentions } : {}) };
}
export type Send = (args: Draft, ctx: Context) => Promise<number>;
export function MessageComposer({
	label,
	send,
	sent,
	roots,
	replies,
	answered,
}: Pick<AskProps, "roots" | "answered" | "replies"> & { label: string; send: Send | undefined; sent: () => void }) {
	const scope = useContext(MentionScope);
	const Picker = useRegistry(AskBot);
	const me = useMe();
	const [asking, setAsking] = useState(false);
	const canAsk = scope && (!scope.peer || replies) && Picker && me?.kind === "person" && me.owner;
	const submit = useAction();
	const [draft, edit] = useState<ComposerValue<PersonChip>>([]);
	const request = useRef("");
	const prefix = useRef<ComposerValue<PersonChip> | undefined>(undefined);
	if (!send) return <footer>Read only</footer>;
	const ready = (value: ComposerValue<PersonChip>) => {
		const { text, mentions } = serialize(value);
		return !!text.trim() && text.length <= 4000 && (mentions?.length ?? 0) <= limit;
	};
	return (
		<div className={s.frame} data-adda-composer="">
			<Composer.Root<PersonChip>
				value={draft}
				readOnly={submit.pending}
				toText={(v) => serialize(v).text}
				onValueChange={(v, details) => {
					const { text, mentions } = serialize(v);
					if (text.length > 4000 || (mentions?.length ?? 0) > limit) {
						details.cancel();
						return;
					}
					request.current = "";
					edit(v);
				}}
				onSubmit={async (v) => {
					if (submit.pending || !ready(v)) return;
					request.current ||= uuidv7();
					const result = await submit.run((ctx) => send({ ...serialize(v), request: request.current }, ctx));
					if (result.kind === "done") {
						request.current = "";
						edit([]);
						sent();
					}
				}}
			>
				<Composer.Panel>
					<Composer.InputGroup>
						<Composer.Prompt aria-label={label} placeholder={label} />
						<Composer.Controls className={s.controls}>
							{scope?.peer
								? canAsk && (
										<IconButton
											hierarchy="tertiary"
											aria-label="Ask a bot"
											title="Ask a bot"
											onClick={() => setAsking(true)}
										>
											@
										</IconButton>
									)
								: scope && <MentionButton prefix={prefix} />}
							<Composer.Submit
								aria-label={label === "Reply in thread" ? "Send reply" : "Send"}
								disabled={!ready(draft)}
							/>
						</Composer.Controls>
					</Composer.InputGroup>
					{scope && !scope.peer && (
						<PersonPicker
							prefix={prefix}
							workspace={scope.channel}
							ask={canAsk ? () => setAsking(true) : undefined}
						/>
					)}
					<ErrorLine text={submit.error} />
				</Composer.Panel>
			</Composer.Root>
			{canAsk && asking && (
				<Picker
					{...scope}
					roots={roots}
					replies={replies}
					close={() => setAsking(false)}
					answered={(post) => {
						setAsking(false);
						answered(post);
					}}
				/>
			)}
		</div>
	);
}

export function ContinueBot({
	root,
	source,
	replies,
	answered,
}: {
	root: Post;
	source: Extract<Reply, { bot: true }>;
	replies: readonly Reply[];
	answered: () => void;
}) {
	const scope = useContext(MentionScope),
		Picker = useRegistry(AskBot),
		me = useMe();
	const [kind, set] = useState<"follow" | "handoff">();
	if (!scope || scope.peer || !Picker || me?.kind !== "person" || !me.owner) return null;
	return (
		<>
			<button type="button" onClick={() => set("follow")}>
				Follow up
			</button>
			{!source.origin?.handedOff && (
				<button type="button" onClick={() => set("handoff")}>
					Hand off
				</button>
			)}
			{kind && (
				<Picker
					{...scope}
					roots={[root]}
					replies={replies}
					continuation={{ kind, reply: source.id, name: source.name, text: source.text, original: root.text }}
					close={() => set(undefined)}
					answered={() => {
						set(undefined);
						answered();
					}}
				/>
			)}
		</>
	);
}
