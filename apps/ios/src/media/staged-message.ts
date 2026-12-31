import type { NewFile, OutboxFile } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { StagedFile } from "./staged-files.ts";
import { markupNotes, sentImage } from "./staged-photos.ts";
import type { StagedPhoto } from "./staged-photos.ts";

/** The outgoing message and the draft copies that are left behind. */
export interface StagedMessage {
  readonly text: string;
  readonly files: readonly NewFile[];
  readonly unsent: readonly string[];
  readonly uploadChat?: IdChat;
}

/** Keep each photo's upload name and annotation references together. */
export function stagedMessage({
  text,
  photos,
  files,
}: {
  text: string;
  photos: readonly StagedPhoto[];
  files: readonly StagedFile[];
}): StagedMessage {
  const reserved =
    photos.length > 0 && files.length > 0 ? new Set(files.map((file) => file.name)) : undefined;
  let number = 0;
  const sent = photos.map((photo) => {
    const { uri } = sentImage(photo);
    const extension = uri.endsWith(".png") ? "png" : "jpg";
    let stem: string;
    do {
      number += 1;
      stem = `photo-${String(number)}`;
    } while (reserved?.has(`${stem}.jpg`) || reserved?.has(`${stem}.png`));
    return { photo, uri, name: `${stem}.${extension}` };
  });
  const notes = sent.flatMap(({ photo, name }) => markupNotes(photo, name) ?? []);
  const uploadChat = files.find((file) => file.uploadChat !== undefined)?.uploadChat;

  return {
    ...(uploadChat === undefined ? {} : { uploadChat }),
    text: [text, ...notes].filter((part) => part !== "").join("\n\n"),
    files: [
      ...sent.map(({ uri, name }) => ({ kind: "local" as const, name, uri })),
      ...files.map((file) =>
        // WARNING: stored drafts distinguish local files from uploaded ones by the uri field.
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

/** Collect the files that the outbox owns locally. */
export function localCopies(files: readonly OutboxFile[] | undefined): readonly string[] {
  return (files ?? []).flatMap((file) => (file.kind === "local" ? [file.uri] : []));
}
