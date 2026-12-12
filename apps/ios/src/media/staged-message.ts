import type { NewFile, OutboxFile } from "@nyte-ai/sdk/connect";
import type { StagedFile } from "./staged-files.ts";
import { markupNotes, sentImage } from "./staged-photos.ts";
import type { StagedPhoto } from "./staged-photos.ts";

/** What the composer hands `connection.outbox.send` or `.edit` for a draft and its attachments. */
export interface StagedMessage {
  /** What was typed, then the comments on each photo's markup. */
  readonly text: string;
  /**
   * The photos, then the files, in the strip's order, each still only on this iPhone. The outbox
   * uploads them before the message goes and deletes each copy once the server keeps it.
   */
  readonly files: readonly NewFile[];
  /**
   * Copies this app keeps that the message doesn't send: a marked-up photo's original. Discard them
   * with `discardAttachment` once the outbox holds the message.
   */
  readonly unsent: readonly string[];
}

/** The message a draft sends: `text` as typed, and the photos and files staged beside it. */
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
      ...files.map((file) => ({ kind: "local" as const, name: file.name, uri: file.uri })),
    ],
    unsent: photos.flatMap((photo) => (photo.markup === undefined ? [] : [photo.original.uri])),
  };
}

/**
 * The copies a queued message still holds on this iPhone, to delete with `discardAttachment` once
 * the outbox no longer sends it: discarded, or refused before its uploads landed.
 */
export function localCopies(files: readonly OutboxFile[] | undefined): readonly string[] {
  return (files ?? []).flatMap((file) => (file.kind === "local" ? [file.uri] : []));
}
