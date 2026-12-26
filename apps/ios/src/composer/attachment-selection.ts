import { attachmentRoom } from "../media/attachment-limits.ts";
import type { StagedFile } from "../media/staged-files.ts";

export interface PendingPhoto {
  readonly key: string;
  readonly source: string | undefined;
  readonly uri: string;
}

export interface ExportingVideo {
  readonly id: string;
  readonly source: string | undefined;
  readonly name: string;
  readonly poster: string | undefined;
  readonly progress: number;
}

export type StripFile =
  | ({ readonly kind: "file" } & StagedFile)
  | ({ readonly kind: "export" } & ExportingVideo);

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

export interface Selection {
  readonly photos: readonly Sourced[];
  readonly pending: readonly PendingPhoto[];
  readonly files: readonly Sourced[];
  readonly exporting: readonly ExportingVideo[];
}

/** The photos a message takes: one that was removed counts out while its thumbnail still folds away. */
export function stayingPhotos<Photo extends Sourced>(
  photos: readonly Photo[],
  leaving: ReadonlySet<string>,
): readonly Photo[] {
  return photos.filter((photo) => !leaving.has(photo.id));
}

export type SourceMark = "none" | "pending" | "staged";

export function sourceMark(source: string, selection: Selection): SourceMark {
  if (staged(source, selection) !== undefined) return "staged";

  return arriving(source, selection) ? "pending" : "none";
}

export function selectionRoom(selection: Selection): number {
  return attachmentRoom({
    photos: selection.photos.length + selection.pending.length,
    files: selection.files.length + selection.exporting.length,
  });
}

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
