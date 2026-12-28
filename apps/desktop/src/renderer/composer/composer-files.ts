import type { UploadFile } from "@nyte-ai/sdk/connect";
import type { ComposerAttachment } from "./composer.tsx";
import type { ComposerFile } from "./file-drop.ts";
import { mentionFileAt } from "../lib/use-folder-files.ts";
import type { MessageReference } from "../shared/message-references.ts";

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

/** An image shown in the composer while it uploads, under the ID its attachment will have. */
export interface ReadingImage {
  readonly id: string;
  readonly name: string;
  readonly previewUrl: string;
  readonly file: File;
}

/** The images among files, each with an object URL to show while it uploads. */
export function readingImages(files: readonly ComposerFile[]): readonly ReadingImage[] {
  return files.filter(attachesInline).map(({ file }) => ({
    id: crypto.randomUUID(),
    name: file.name,
    previewUrl: URL.createObjectURL(file),
    file,
  }));
}

/** Uploads the images being read, and names the files that can't be attached. */
export async function attachComposerFiles(args: {
  readonly files: readonly ComposerFile[];
  readonly reading: readonly ReadingImage[];
  readonly upload: UploadFile;
}): Promise<{
  readonly attachments: readonly ComposerAttachment[];
  readonly error: string | undefined;
}> {
  const unreachable = args.files.flatMap((entry) =>
    attachesInline(entry) ? [] : [entry.file.name],
  );

  const results = await Promise.allSettled(
    args.reading.map(async ({ id, name, previewUrl, file }): Promise<ComposerAttachment> => ({
      kind: "image",
      id,
      name,
      previewUrl,
      upload: await args.upload(file),
    })),
  );

  const attachments = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );

  const failed = results.flatMap((result, index) => {
    const image = args.reading[index];

    if (result.status === "fulfilled" || image === undefined) return [];
    URL.revokeObjectURL(image.previewUrl);

    return [{ name: image.name, cause: result.reason }];
  });

  const reason = failed[0]?.cause instanceof Error ? ` ${failed[0].cause.message}` : "";

  const errors = [
    ...(failed.length > 0
      ? [`Couldn’t upload ${failed.map((item) => item.name).join(", ")}.${reason}`]
      : []),
    ...(unreachable.length > 0
      ? [
          `Save ${unreachable.join(", ")} to disk, then attach ${unreachable.length === 1 ? "it" : "them"} again.`,
        ]
      : []),
  ];

  return { attachments, error: errors.length === 0 ? undefined : errors.join(" ") };
}

export interface Intake {
  readonly reading: readonly ReadingImage[];
  readonly error: string | undefined;
}

export const NO_INTAKE: Intake = { reading: [], error: undefined };

export type IntakeEvent =
  | { readonly kind: "reading"; readonly images: readonly ReadingImage[] }
  | { readonly kind: "read"; readonly error: string | undefined }
  | { readonly kind: "settled"; readonly images: readonly ReadingImage[] }
  | { readonly kind: "cleared" };

export function nextIntake(intake: Intake, event: IntakeEvent): Intake {
  switch (event.kind) {
    case "reading":
      return { ...intake, reading: [...intake.reading, ...event.images] };
    case "read":
      return intake.error === event.error ? intake : { ...intake, error: event.error };
    case "settled":
      return {
        ...intake,
        reading: intake.reading.filter((image) => !event.images.includes(image)),
      };
    case "cleared":
      return intake.error === undefined ? intake : { ...intake, error: undefined };
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

/** Shows the images among files while they upload, then attaches each in the same step that stops showing it as read. */
export async function takeFiles(input: {
  readonly files: readonly ComposerFile[];
  readonly upload: UploadFile;
  readonly signal: AbortSignal | undefined;
  readonly step: (event: IntakeEvent) => void;
  readonly attach: (attachments: readonly ComposerAttachment[]) => void;
}): Promise<string | undefined> {
  const images = readingImages(input.files);
  input.step({ kind: "reading", images });

  const result = await attachComposerFiles({
    files: input.files,
    reading: images,
    upload: input.upload,
  });
  input.step({ kind: "settled", images });

  if (input.signal?.aborted === true) {
    for (const attachment of result.attachments) {
      if (attachment.kind === "image") URL.revokeObjectURL(attachment.previewUrl);
    }
    input.signal.throwIfAborted();
  }

  if (result.attachments.length > 0) input.attach(result.attachments);
  input.step({ kind: "read", error: result.error });

  return result.error;
}
