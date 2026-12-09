import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { DraftPart } from "./attachments.ts";

const StagedFileSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  mime: Type.String(),
  size: Type.Number(),
  uri: Type.String(),
  source: Type.Optional(Type.String()),
  poster: Type.Optional(Type.String()),
  seconds: Type.Optional(Type.Number()),
});

const StagedFilesSchema = Type.Array(StagedFileSchema);

/**
 * A file in the composer that isn't a photo: this app's copy of it, with its real name and type. A
 * video also keeps the library item it came from (`source`), which marks it chosen in the grid and
 * the tray, a poster frame beside its copy, and how many seconds it runs.
 */
export type StagedFile = Static<typeof StagedFileSchema>;

let lastParse: { readonly text: string; readonly files: readonly StagedFile[] } | undefined;

/** The staged files `text` holds, or none when it is missing or unreadable. */
export function parseStagedFiles(text: string | undefined): readonly StagedFile[] {
  if (text === undefined) return [];

  if (lastParse?.text === text) return lastParse.files;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const files = Value.Check(StagedFilesSchema, value) ? value : [];
  lastParse = { text, files };

  return files;
}

/** The parts a message's files add, in the strip's order. */
export function fileParts(files: readonly StagedFile[]): DraftPart[] {
  return files.map((file) => ({
    kind: "file",
    name: file.name,
    mime: file.mime,
    size: file.size,
    uri: file.uri,
  }));
}

/** The SF Symbol a file chip leads with, by what the file holds. */
export function fileSymbol(
  mime: string,
): "doc.richtext.fill" | "doc.text.fill" | "doc.zipper" | "waveform" | "film" | "doc.fill" {
  if (mime === "application/pdf") return "doc.richtext.fill";

  if (mime.startsWith("text/") || mime === "application/json") return "doc.text.fill";

  if (mime === "application/zip" || mime === "application/gzip") return "doc.zipper";

  if (mime.startsWith("audio/")) return "waveform";

  if (mime.startsWith("video/")) return "film";

  return "doc.fill";
}
