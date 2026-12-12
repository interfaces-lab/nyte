import type { UploadFile } from "@nyte-ai/sdk/connect";
import type { ComposerAttachment } from "./composer.tsx";
import type { ComposerFile } from "./file-drop.ts";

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

export async function attachComposerFiles(args: {
  readonly files: readonly ComposerFile[];
  readonly upload: UploadFile;
}): Promise<{
  readonly attachments: readonly ComposerAttachment[];
  readonly error: string | undefined;
}> {
  const uploads: File[] = [];
  const folders: string[] = [];

  for (const { kind, file } of args.files) {
    if (kind === "folder") folders.push(file.name);
    else uploads.push(file);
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
      ? `Couldn't upload ${failed.map((item) => item.name).join(", ")}.${reason}`
      : folders.length > 0
        ? `${folders.join(", ")} ${folders.length === 1 ? "is a folder" : "are folders"}; mention ${folders.length === 1 ? "it" : "them"} with @ instead.`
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
      input.signal?.throwIfAborted();

      if (result.attachments.length > 0) input.attach(result.attachments);
      input.step({ kind: "read", error: result.error });

      return result.error;
    })
    .finally(() => input.step({ kind: "settled" }));
}
