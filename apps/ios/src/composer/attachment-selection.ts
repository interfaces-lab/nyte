import { attachmentRoom } from "../media/attachment-limits.ts";
import type { StagedFile } from "../media/staged-files.ts";
import { sentImage } from "../media/staged-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";

/** A photo keeps its place among the other picks as they finish or disappear. */
export interface PendingPhoto {
  readonly key: string;
  readonly source: string | undefined;
  readonly uri: string;
  readonly earlier: ReadonlySet<string>;
}

/** The strip shows the poster and export progress until a video becomes a file. */
export interface ExportingVideo {
  readonly id: string;
  readonly source: string | undefined;
  readonly name: string;
  readonly poster: string | undefined;
  readonly progress: number;
}

/** File chips include videos that can still be canceled. */
export type StripFile =
  | ({ readonly kind: "file" } & StagedFile)
  | ({ readonly kind: "export" } & ExportingVideo);

/** The picker counts staged and preparing attachments against the same limit. */
export interface Selection {
  readonly photos: readonly StagedPhoto[];
  readonly pending: readonly PendingPhoto[];
  readonly files: readonly StagedFile[];
  readonly exporting: readonly ExportingVideo[];
}

/** A source stays selected while the app prepares a photo or exports a video. */
export type SourceMark = "none" | "pending" | "staged";

/** A tap can attach a new item or remove one that has finished preparing. */
export type Toggle =
  | { readonly kind: "add" }
  | { readonly kind: "remove"; readonly from: "photos" | "files"; readonly id: string }
  | { readonly kind: "ignored"; readonly reason: "full" | "pending" };

/** Use the same order for the composer thumbnails and the badges on library items. */
export function attachmentStrip(selection: Selection) {
  const thumbs = selection.photos.map((photo) => ({
    key: photo.id,
    source: photo.source,
    uri: sentImage(photo).uri,
    pending: false,
  }));
  for (const { key, source, uri, earlier } of selection.pending) {
    const index = thumbs.findIndex((thumb) => !earlier.has(thumb.key));
    if (thumbs[index]?.key === key) continue;
    thumbs.splice(index < 0 ? thumbs.length : index, 0, { key, source, uri, pending: true });
  }
  const files: StripFile[] = [
    ...selection.files.map((file) => ({ kind: "file" as const, ...file })),
    ...selection.exporting.map((video) => ({ kind: "export" as const, ...video })),
  ];
  const order = new Map<string, number>();
  thumbs.forEach(({ source }, index) => {
    if (source !== undefined) order.set(source, index + 1);
  });
  files.forEach(({ source }, index) => {
    if (source !== undefined) order.set(source, thumbs.length + index + 1);
  });

  return { thumbs, files, order, stack: indexPhotoStack(thumbs.length, files) };
}

const NO_INDEXES: ReadonlyMap<string, number> = new Map();

/** Counts thumbnails in the draft stack and maps restored image files to their stack indexes. */
export function indexPhotoStack(thumbCount: number, files: readonly StripFile[]) {
  let count = thumbCount;
  let indexes: Map<string, number> | undefined;
  for (const file of files) {
    if (file.kind !== "file" || file.poster === undefined || !file.mime.startsWith("image/")) {
      continue;
    }
    indexes ??= new Map();
    indexes.set(file.id, count);
    count++;
  }
  return { count, indexes: indexes ?? NO_INDEXES };
}

/** Insert a prepared photo into the draft in selection order, ignoring removed picks. */
export function stagePhoto(
  photos: readonly StagedPhoto[],
  pick: PendingPhoto,
  original: StagedPhoto["original"],
): readonly StagedPhoto[] {
  const next = photos.slice();
  const index = photos.findIndex((photo) => !pick.earlier.has(photo.id));
  next.splice(index < 0 ? next.length : index, 0, { id: pick.key, source: pick.source, original });
  return next;
}

/** Excludes removed photos while their thumbnails finish folding away. */
export function photosToSend(
  photos: readonly StagedPhoto[],
  leaving: ReadonlySet<string>,
): readonly StagedPhoto[] {
  if (leaving.size === 0) return photos;
  return photos.filter((photo) => !leaving.has(photo.id));
}

/** Describes the badge on a library item. */
export function sourceMark(source: string, selection: Selection): SourceMark {
  if (findStagedSource(source, selection) !== undefined) return "staged";

  return hasPendingSource(source, selection) ? "pending" : "none";
}

/** Returns the remaining attachment slots including pending work. */
export function selectionRoom(selection: Selection): number {
  return attachmentRoom({
    photos: selection.photos.length + selection.pending.length,
    files: selection.files.length + selection.exporting.length,
  });
}

/** Keeps a second tap from starting another preparation for the same asset. */
export function toggleSource(source: string, selection: Selection): Toggle {
  const staged = findStagedSource(source, selection);

  if (staged !== undefined) return { kind: "remove", ...staged };

  if (hasPendingSource(source, selection)) return { kind: "ignored", reason: "pending" };

  return selectionRoom(selection) > 0 ? { kind: "add" } : { kind: "ignored", reason: "full" };
}

function findStagedSource(
  source: string,
  selection: Selection,
): { readonly from: "photos" | "files"; readonly id: string } | undefined {
  const photo = selection.photos.find((item) => item.source === source);

  if (photo !== undefined) return { from: "photos", id: photo.id };
  const file = selection.files.find((item) => item.source === source);

  return file === undefined ? undefined : { from: "files", id: file.id };
}

function hasPendingSource(source: string, selection: Selection): boolean {
  return (
    selection.pending.some((photo) => photo.source === source) ||
    selection.exporting.some((video) => video.source === source)
  );
}
