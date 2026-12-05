import { attachmentRoom } from "../media/attachment-limits.ts";
import type { StagedFile } from "../media/staged-files.ts";

/** A library photo on its way into the strip: picked, shown from its library copy, not yet a JPEG. */
export interface PendingPhoto {
  readonly key: string;
  /** The library photo it came from, or none for a camera shot or a file. */
  readonly source: string | undefined;
  readonly uri: string;
}

/**
 * A video on its way into the strip: picked, pasted or dropped, and exporting small enough to
 * send. `id` is its export job, which removing its chip cancels.
 */
export interface ExportingVideo {
  readonly id: string;
  /** The library video it came from, or none for a file. */
  readonly source: string | undefined;
  readonly name: string;
  /** A picture to show meanwhile: the library video's poster frame, or none for a file. */
  readonly poster: string | undefined;
  /** From 0 to 1. */
  readonly progress: number;
}

/** A chip in the strip: a staged file or video, or a video still exporting. */
export type StripFile =
  | ({ readonly kind: "file" } & StagedFile)
  | ({ readonly kind: "export" } & ExportingVideo);

/** The strip's chips, in order: staged files, then the videos still exporting. */
export function stripFiles(
  files: readonly StagedFile[],
  exporting: readonly ExportingVideo[],
): StripFile[] {
  return [
    ...files.map((file) => ({ kind: "file" as const, ...file })),
    ...exporting.map((video) => ({ kind: "export" as const, ...video })),
  ];
}

interface Sourced {
  readonly id: string;
  readonly source?: string | undefined;
}

/** What the strip holds, as choosing a library photo or video sees it. */
export interface Selection {
  readonly photos: readonly Sourced[];
  readonly pending: readonly PendingPhoto[];
  /** Staged files and videos. */
  readonly files: readonly Sourced[];
  readonly exporting: readonly ExportingVideo[];
}

/** Whether a library item is in the strip (`staged`), on its way there (`pending`), or neither. */
export type SourceMark = "none" | "pending" | "staged";

export function sourceMark(source: string, selection: Selection): SourceMark {
  if (staged(source, selection) !== undefined) return "staged";

  return arriving(source, selection) ? "pending" : "none";
}

/** How many more attachments the strip takes, counting the ones still on their way. */
export function selectionRoom(selection: Selection): number {
  return attachmentRoom({
    photos: selection.photos.length + selection.pending.length,
    files: selection.files.length + selection.exporting.length,
  });
}

/**
 * What tapping a library photo or video does. One outside the strip is added while there is room,
 * one in it is taken out again from the photos or the files, and one still on its way is left to
 * arrive.
 */
export type Toggle =
  | { readonly kind: "add" }
  | { readonly kind: "remove"; readonly from: "photos" | "files"; readonly id: string }
  | { readonly kind: "ignored"; readonly reason: "full" | "pending" };

export function toggleSource(source: string, selection: Selection): Toggle {
  const found = staged(source, selection);

  if (found !== undefined) return { kind: "remove", ...found };

  if (arriving(source, selection)) return { kind: "ignored", reason: "pending" };

  return selectionRoom(selection) > 0 ? { kind: "add" } : { kind: "ignored", reason: "full" };
}

/** Each chosen library item's place in the strip, counted from one, for its badge. */
export function sourceOrder(selection: Selection): ReadonlyMap<string, number> {
  const order = new Map<string, number>();
  const strip = [
    ...selection.photos,
    ...selection.pending,
    ...selection.files,
    ...selection.exporting,
  ];

  strip.forEach((item, index) => {
    if (item.source !== undefined) order.set(item.source, index + 1);
  });

  return order;
}

function staged(
  source: string,
  selection: Selection,
): { readonly from: "photos" | "files"; readonly id: string } | undefined {
  const photo = selection.photos.find((item) => item.source === source);

  if (photo !== undefined) return { from: "photos", id: photo.id };
  const file = selection.files.find((item) => item.source === source);

  return file === undefined ? undefined : { from: "files", id: file.id };
}

function arriving(source: string, selection: Selection): boolean {
  return (
    selection.pending.some((photo) => photo.source === source) ||
    selection.exporting.some((video) => video.source === source)
  );
}
