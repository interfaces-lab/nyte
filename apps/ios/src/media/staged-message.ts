import type { NewFile, OutboxFile } from "@nyte-ai/sdk/connect";
import type { StagedFile } from "./staged-files.ts";
import { markupNotes, sentImage } from "./staged-photos.ts";
import type { StagedPhoto } from "./staged-photos.ts";

export interface StagedMessage {
  readonly text: string;
  readonly files: readonly NewFile[];
  readonly unsent: readonly string[];
}

export function stagedMessage({
  text,
  photos,
  files,
}: {
  text: string;
  photos: readonly StagedPhoto[];
  files: readonly StagedFile[];
}): StagedMessage {
  const sent = photos.map((photo, index) => ({
    photo,
    name: `photo-${String(index + 1)}.jpg`,
  }));
  const notes = sent.flatMap(({ photo, name }) => markupNotes(photo, name) ?? []);

  return {
    text: [text, ...notes].filter((part) => part !== "").join("\n\n"),
    files: [
      ...sent.map(({ photo, name }) => ({
        kind: "local" as const,
        name,
        uri: sentImage(photo).uri,
      })),
      ...files.map((file) =>
        "uri" in file
          ? { kind: "local" as const, name: file.name, uri: file.uri }
          : {
              kind: "uploaded" as const,
              file: { path: file.path, name: file.name, mime: file.mime, size: file.size },
            },
      ),
    ],
    unsent: photos.flatMap((photo) => (photo.markup === undefined ? [] : [photo.original.uri])),
  };
}

export function localCopies(files: readonly OutboxFile[] | undefined): readonly string[] {
  return (files ?? []).flatMap((file) => (file.kind === "local" ? [file.uri] : []));
}
