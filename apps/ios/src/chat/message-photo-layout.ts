import type { OutboxFile } from "@nyte-ai/sdk/connect";
import { imageExtension, replyImageSize } from "./reply-image-source.ts";

type AttachmentGroup =
  | { readonly kind: "file"; readonly start: number }
  | { readonly kind: "photos"; readonly start: number; count: number };

interface Tile {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Layout {
  readonly width: number;
  readonly height: number;
  readonly tiles: readonly Tile[];
}

/** Groups consecutive photos without moving documents or merging duplicate paths. */
export function attachmentGroups(files: readonly OutboxFile[]): readonly AttachmentGroup[] {
  const groups: AttachmentGroup[] = [];
  for (const [start, file] of files.entries()) {
    const last = groups.at(-1);
    if (!shownAsPhoto(file)) groups.push({ kind: "file", start });
    else if (last?.kind === "photos") last.count++;
    else groups.push({ kind: "photos", start, count: 1 });
  }
  return groups;
}

/** A local pick has a name until the server supplies its content type. */
export function shownAsPhoto(file: OutboxFile): boolean {
  return file.kind === "local" ? imageExtension(file.name) : file.file.mime.startsWith("image/");
}

/** Returns the failure label for the first remaining local file, in outbox upload order. */
export function refusedUploadLabel(files: readonly OutboxFile[] | undefined): string | undefined {
  let photos = 0;
  for (const file of files ?? []) {
    const photo = shownAsPhoto(file);
    if (photo) photos++;
    if (file.kind === "local") {
      return photo ? `Photo ${String(photos)} failed` : `${file.name} failed`;
    }
  }
  return undefined;
}

/** Fits a single photo to its aspect and reserves each grid tile before downloads finish. */
export function photoLayout(
  count: number,
  width: number,
  gap: number,
  aspect: number | undefined,
): Layout {
  if (count === 1) {
    const size = replyImageSize(aspect ?? 1, width);
    return { ...size, tiles: [{ x: 0, y: 0, ...size }] };
  }

  const half = (width - gap) / 2;
  if (count === 3) {
    return {
      width,
      height: width,
      tiles: [
        { x: 0, y: 0, width: half, height: width },
        { x: half + gap, y: 0, width: half, height: half },
        { x: half + gap, y: half + gap, width: half, height: half },
      ],
    };
  }

  const tiles: Tile[] = [];
  const height = count <= 4 ? half : (width - gap * 2) / 3;
  let y = 0;
  while (tiles.length < count) {
    const columns = count - tiles.length >= 5 || count - tiles.length === 3 ? 3 : 2;
    const cell = (width - gap * (columns - 1)) / columns;
    for (let column = 0; column < columns; column++) {
      tiles.push({ x: column * (cell + gap), y, width: cell, height });
    }
    y += height + gap;
  }
  return { width, height: y - gap, tiles };
}
