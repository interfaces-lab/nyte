import { Type } from "typebox";
import type { Static } from "typebox";
import { listParser } from "../store/saved.ts";

const about = {
  id: Type.String(),
  name: Type.String(),
  mime: Type.String(),
  source: Type.Optional(Type.String()),
  poster: Type.Optional(Type.String()),
  seconds: Type.Optional(Type.Number()),
  uploadChat: Type.Optional(Type.String()),
};

const StagedFileSchema = Type.Union([
  Type.Object({ ...about, uri: Type.String(), size: Type.Optional(Type.Number()) }),
  Type.Object({ ...about, path: Type.String(), size: Type.Number() }),
]);

/** A draft file can still be local or already on the Mac. */
export type StagedFile = Static<typeof StagedFileSchema>;

/** Reads the saved attachment strip in display order. */
export const parseStagedFiles = listParser(StagedFileSchema);

/** Selects a file glyph when the composer has no preview. */
export function fileSymbol(
  mime: string,
):
  | "photo.fill"
  | "doc.richtext.fill"
  | "doc.text.fill"
  | "doc.zipper"
  | "waveform"
  | "film"
  | "doc.fill" {
  if (mime.startsWith("image/")) return "photo.fill";

  if (mime === "application/pdf") return "doc.richtext.fill";

  if (mime.startsWith("text/") || mime === "application/json") return "doc.text.fill";

  if (mime === "application/zip" || mime === "application/gzip") return "doc.zipper";

  if (mime.startsWith("audio/")) return "waveform";

  if (mime.startsWith("video/")) return "film";

  return "doc.fill";
}
