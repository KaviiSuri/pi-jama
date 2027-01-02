import { Composer, type ComposerValue, IconButton } from "@earendil-works/elanor-react";
import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMe, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useContext, useRef, useState } from "react";
import { AskBot, type AskProps } from "./ask.ts";
import { upload, useAttachment } from "./attachment-view.tsx";
import type { Post, Reply } from "./contract.ts";
import { useEditVersion } from "./edit-view.tsx";
import { type Draft, limit, type Mention } from "./mention.ts";
import { MentionButton, MentionScope, type PersonChip, PersonPicker } from "./mention-picker.tsx";
import s from "./message-composer.module.css";
import { ConversationShown, TypingLine, useTyping } from "./typing-view.tsx";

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
	root = 0,
	send,
	sent,
	roots,
	replies,
	answered,
}: Pick<AskProps, "roots" | "answered" | "replies"> & {
	root?: number;
	label: string;
	send: Send | undefined;
	sent: () => void;
}) {
	const scope = useContext(MentionScope);
	const Picker = useRegistry(AskBot);
	const me = useMe();
	const version = useEditVersion();
	const [asking, setAsking] = useState<number>();
	const canAsk =
		scope && (!root || roots.length > 0) && (!scope.peer || replies) && Picker && me?.kind === "person" && me.owner;
	const submit = useAction();
	const [draft, edit] = useState<ComposerValue<PersonChip>>([]);
	const request = useRef("");
	const attachment = useAttachment(submit.pending, () => {
		request.current = "";
	});
	const prefix = useRef<ComposerValue<PersonChip> | undefined>(undefined);
	const shown = useContext(ConversationShown);
	const channel = shown && scope && !scope.peer ? scope.channel : undefined;
	const typing = useTyping(send ? channel : undefined, root);
	const status = channel && <TypingLine workspace={channel} root={root} />;
	if (!send)
		return (
			<>
				{status}
				<footer>Read only</footer>
			</>
		);
	const ready = (value: ComposerValue<PersonChip>) => {
		const { text, mentions } = serialize(value);
		return (!!text.trim() || !!attachment.file) && text.length <= 4000 && (mentions?.length ?? 0) <= limit;
	};
	return (
		<div className={s.frame} data-adda-composer="">
			{status}
			<Composer.Root<PersonChip>
				value={draft}
				onAttach={attachment.onAttach}
				readOnly={submit.pending}
				toText={(v) => serialize(v).text}
				onValueChange={(v, details) => {
					const { text, mentions } = serialize(v);
					if (text.length > 4000 || (mentions?.length ?? 0) > limit) {
						details.cancel();
						return;
					}
					request.current = "";
					typing(!!text.trim());
					edit(v);
				}}
				onSubmit={async (v) => {
					if (submit.pending || !ready(v)) return;
					typing(false);
					request.current ||= uuidv7();
					const draft = serialize(v);
					const requestId = request.current;
					const result = await submit.run(async (ctx) =>
						send(
							{
								...draft,
								text: draft.text.trim() ? draft.text : "File attached",
								request: requestId,
								...(attachment.file ? { upload: await upload(attachment.file) } : {}),
							},
							ctx,
						),
					);
					if (result.kind === "done") {
						request.current = "";
						attachment.clear();
						edit([]);
						sent();
					}
				}}
			>
				<Composer.Panel>
					{attachment.status}
					<Composer.InputGroup>
						<Composer.Prompt onBlur={() => typing(false)} aria-label={label} placeholder={label} />
						<Composer.Controls className={s.controls}>
							{scope?.peer
								? canAsk && (
										<IconButton
											hierarchy="tertiary"
											aria-label="Ask a bot"
											title="Ask a bot"
											onClick={() => setAsking(version)}
										>
											@
										</IconButton>
									)
								: scope && <MentionButton prefix={prefix} />}
							{attachment.control}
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
							ask={canAsk ? () => setAsking(version) : undefined}
						/>
					)}
					<ErrorLine text={submit.error} />
				</Composer.Panel>
			</Composer.Root>
			{canAsk && asking === version && (
				<Picker
					{...scope}
					roots={roots.map(withoutFile)}
					replies={replies?.map(withoutFile)}
					close={() => setAsking(undefined)}
					answered={(post) => {
						setAsking(undefined);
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
	const version = useEditVersion();
	const [request, set] = useState<{ version: number; kind: "follow" | "handoff" }>();
	const kind = request?.version === version ? request.kind : undefined;
	if (!scope || scope.peer || !Picker || me?.kind !== "person" || !me.owner) return null;
	return (
		<>
			<button type="button" onClick={() => set({ version, kind: "follow" })}>
				Follow up
			</button>
			{!source.origin?.handedOff && (
				<button type="button" onClick={() => set({ version, kind: "handoff" })}>
					Hand off
				</button>
			)}
			{kind && (
				<Picker
					{...scope}
					roots={[withoutFile(root)]}
					replies={replies?.map(withoutFile)}
					continuation={{
						kind,
						reply: source.id,
						name: source.name,
						text: source.text,
						original: root.text,
						revision: root.revision ?? 0,
					}}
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

function withoutFile<T extends Post | Reply>(message: T): T {
	const copy = { ...message };
	delete copy.attachment;
	return copy;
}
