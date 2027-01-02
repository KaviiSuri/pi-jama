import { Button, IconButton } from "@earendil-works/elanor-react";
import { type Context, formatBytes } from "@earendil-works/pi-roam/v1";
import { DownloadIcon, ErrorLine, UploadFileIcon, useAction } from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useRef, useState } from "react";
import s from "./attachment.module.css";
import { type Attachment, attachmentLimit, basename, type Upload } from "./attachment.ts";
import type { Target } from "./reaction.ts";

export const Downloads = createContext<((target: Target, ctx: Context) => Promise<Uint8Array>) | undefined>(undefined);

export function Download({ attachment, target }: { attachment: Attachment; target: Target }) {
	const read = useContext(Downloads);
	const action = useAction();
	if (!read) return null;
	return (
		<div className={s.file}>
			<Button
				hierarchy="secondary"
				iconStart={<DownloadIcon />}
				disabled={action.pending}
				aria-label={`Download ${attachment.name}`}
				onClick={() =>
					action.run(async (ctx) => {
						const bytes = await read(target, ctx);
						const link = document.createElement("a");
						link.download = attachment.name;
						link.href = URL.createObjectURL(
							new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
						);
						try {
							link.click();
						} finally {
							setTimeout(() => URL.revokeObjectURL(link.href), 1000);
						}
					})
				}
			>
				Download
			</Button>
			<bdi title={attachment.name}>{attachment.name}</bdi>
			<small>{formatBytes(attachment.size)}</small>
			<ErrorLine text={action.error} />
		</div>
	);
}

// Hold a browser File locally; read it only on the explicit send action.
export async function upload(file: File): Promise<Upload> {
	return { name: basename(file.name), data: new Uint8Array(await file.arrayBuffer()) };
}
export function Attach({
	disabled,
	select,
}: {
	disabled: boolean;
	select: (file: File | undefined, error?: string) => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<>
			<input
				type="file"
				hidden
				ref={input}
				disabled={disabled}
				onChange={(e) => {
					const file = e.currentTarget.files?.[0];
					e.currentTarget.value = "";
					if (!file) return;
					if (!file.size || file.size > attachmentLimit)
						select(undefined, "Choose a file between 1 byte and 1 MiB.");
					else select(file);
				}}
			/>
			<IconButton
				hierarchy="tertiary"
				aria-label="Attach file"
				title="Attach one file (up to 1 MiB)"
				disabled={disabled}
				onClick={() => input.current?.click()}
			>
				<UploadFileIcon />
			</IconButton>
		</>
	);
}
export function useAttachment(pending: boolean, reset: () => void) {
	const [file, setFile] = useState<File>();
	const [error, setError] = useState<string>();
	function select(next?: File, problem?: string) {
		reset();
		setFile(next);
		setError(problem);
	}
	return {
		file,
		clear: () => select(),
		control: <Attach disabled={pending} select={select} />,
		status: file ? (
			<div className={s.file}>
				<bdi>{basename(file.name)}</bdi>
				<small>{formatBytes(file.size)}</small>
				<Button hierarchy="tertiary" disabled={pending} onClick={() => select()}>
					Remove
				</Button>
			</div>
		) : (
			<ErrorLine text={error} />
		),
	};
}
