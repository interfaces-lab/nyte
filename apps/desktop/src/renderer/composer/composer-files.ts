import type { UploadFile } from "@nyte-ai/sdk/connect";
import type { ComposerAttachment } from "./composer.tsx";
import type { ComposerFile } from "./file-drop.ts";
import { mentionFileAt } from "../feeds/use-folder-files.ts";
import type { MessageReference } from "./message-references.ts";

const INLINE_IMAGE_TYPE_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ["bmp", "image/bmp"],
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set(INLINE_IMAGE_TYPE_BY_EXTENSION.values());

function inlineImageType(file: File): string | undefined {
  const type = file.type.toLowerCase();

  if (type !== "" && type !== "application/octet-stream") {
    return INLINE_IMAGE_TYPES.has(type) ? type : undefined;
  }

  const dot = file.name.lastIndexOf(".");

  if (dot <= 0) return undefined;

  return INLINE_IMAGE_TYPE_BY_EXTENSION.get(file.name.slice(dot + 1).toLowerCase());
}

function attachesInline({ kind, file }: ComposerFile): boolean {
  return kind === "file" && inlineImageType(file) !== undefined;
}

/**
 * Images are attached; every other file and folder is mentioned by its path on disk.
 * What has no path stays in `attach`, so attaching it names it.
 */
export function mentionComposerFiles(
  files: readonly ComposerFile[],
  pathForFile: (file: File) => string,
): { readonly mentions: readonly MessageReference[]; readonly attach: readonly ComposerFile[] } {
  const mentions: MessageReference[] = [];
  const attach: ComposerFile[] = [];

  for (const entry of files) {
    const path = attachesInline(entry) ? "" : pathForFile(entry.file);

    if (path === "") attach.push(entry);
    else mentions.push({ kind: "file", file: mentionFileAt(path, entry.kind) });
  }

  return { mentions, attach };
}

export async function attachComposerFiles(args: {
  readonly files: readonly ComposerFile[];
  readonly upload: UploadFile;
}): Promise<{
  readonly attachments: readonly ComposerAttachment[];
  readonly error: string | undefined;
}> {
  const uploads: File[] = [];
  const unreachable: string[] = [];

  for (const entry of args.files) {
    if (attachesInline(entry)) uploads.push(entry.file);
    else unreachable.push(entry.file.name);
  }

  const results = await Promise.allSettled(
    uploads.map(async (file): Promise<ComposerAttachment> => {
      const upload = await args.upload(file);
      const id = crypto.randomUUID();

      return inlineImageType(file) === undefined
        ? { kind: "file", id, name: file.name, upload }
        : { kind: "image", id, name: file.name, previewUrl: URL.createObjectURL(file), upload };
    }),
  );

  const attachments = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );

  const failed = results.flatMap((result, index) =>
    result.status === "rejected" ? [{ name: uploads[index]?.name, cause: result.reason }] : [],
  );

  const reason = failed[0]?.cause instanceof Error ? ` ${failed[0].cause.message}` : "";

  const error =
    failed.length > 0
      ? `Couldn’t upload ${failed.map((item) => item.name).join(", ")}.${reason}`
      : unreachable.length > 0
        ? `Save ${unreachable.join(", ")} to disk, then attach ${unreachable.length === 1 ? "it" : "them"} again.`
        : undefined;

  return { attachments, error };
}

export interface Intake {
  readonly reads: number;
  readonly error: string | undefined;
}

export const NO_INTAKE: Intake = { reads: 0, error: undefined };

export type IntakeEvent =
  | { readonly kind: "reading" }
  | { readonly kind: "read"; readonly error: string | undefined }
  | { readonly kind: "settled" }
  | { readonly kind: "cleared" };

export function nextIntake(intake: Intake, event: IntakeEvent): Intake {
  switch (event.kind) {
    case "reading":
      return { ...intake, reads: intake.reads + 1 };
    case "read":
      return intake.error === event.error ? intake : { ...intake, error: event.error };
    case "settled":
      return { ...intake, reads: intake.reads - 1 };
    case "cleared":
      return intake.error === undefined ? intake : { ...intake, error: undefined };
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

export async function takeFiles(input: {
  readonly files: readonly ComposerFile[];
  readonly upload: UploadFile;
  readonly signal: AbortSignal | undefined;
  readonly step: (event: IntakeEvent) => void;
  readonly attach: (attachments: readonly ComposerAttachment[]) => void;
}): Promise<string | undefined> {
  input.step({ kind: "reading" });

  return attachComposerFiles({ files: input.files, upload: input.upload })
    .then((result) => {
      if (input.signal?.aborted === true) {
        for (const attachment of result.attachments) {
          if (attachment.kind === "image") URL.revokeObjectURL(attachment.previewUrl);
        }
        input.signal.throwIfAborted();
      }

      if (result.attachments.length > 0) input.attach(result.attachments);
      input.step({ kind: "read", error: result.error });

      return result.error;
    })
    .finally(() => input.step({ kind: "settled" }));
}
