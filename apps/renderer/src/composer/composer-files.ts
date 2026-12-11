import { mentionFileAt } from "../references/message-references.ts";
import type { ComposerImageAttachment } from "./composer-draft.ts";
import type { ComposerEditorHandle } from "./composer-editor.tsx";
import type { ComposerFile } from "./composer-file-drop.ts";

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

function bytesToBase64(bytes: Uint8Array): string {
  if ("toBase64" in bytes && typeof bytes.toBase64 === "function") {
    return bytes.toBase64();
  }

  let binary = "";
  const chunk = 32_768;

  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }

  return btoa(binary);
}

function defaultPathForFile(file: File): string {
  return "path" in file && typeof file.path === "string" ? file.path : "";
}

export function imageAttachment(
  name: string,
  mimeType: string,
  bytes: Uint8Array,
): ComposerImageAttachment {
  return {
    id: crypto.randomUUID(),
    name,
    content: { type: "image", data: bytesToBase64(bytes), mimeType },
  };
}

export async function attachComposerFiles(args: {
  readonly files: readonly ComposerFile[];
  readonly editor: ComposerEditorHandle | null;
  readonly resolveFilePath?: (file: File) => string;
}): Promise<{
  readonly attachments: readonly ComposerImageAttachment[];
  readonly error: string | undefined;
}> {
  const images: { readonly file: File; readonly mimeType: string }[] = [];
  const unreachable: string[] = [];
  const resolvePath = args.resolveFilePath ?? defaultPathForFile;

  for (const { kind, file } of args.files) {
    const mimeType = kind === "file" ? inlineImageType(file) : undefined;

    if (mimeType !== undefined) {
      images.push({ file, mimeType });
      continue;
    }
    const path = resolvePath(file);

    if (path === "") unreachable.push(file.name);
    else args.editor?.insertReference({ kind: "file", file: mentionFileAt(path, kind) });
  }

  const results = await Promise.allSettled(
    images.map(async ({ file, mimeType }) =>
      imageAttachment(file.name, mimeType, new Uint8Array(await file.arrayBuffer())),
    ),
  );

  const attachments = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );

  const error =
    attachments.length !== images.length
      ? "Some images could not be read."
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
  readonly editor: ComposerEditorHandle | null;
  readonly signal: AbortSignal | undefined;
  readonly resolveFilePath?: (file: File) => string;
  readonly step: (event: IntakeEvent) => void;
  readonly attach: (attachments: readonly ComposerImageAttachment[]) => void;
}): Promise<string | undefined> {
  input.step({ kind: "reading" });

  return attachComposerFiles({
    files: input.files,
    editor: input.editor,
    resolveFilePath: input.resolveFilePath,
  })
    .then((result) => {
      input.signal?.throwIfAborted();

      if (result.attachments.length > 0) input.attach(result.attachments);
      input.step({ kind: "read", error: result.error });

      return result.error;
    })
    .finally(() => input.step({ kind: "settled" }));
}
