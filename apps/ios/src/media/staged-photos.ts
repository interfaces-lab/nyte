import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { DraftPart, PreparedImage } from "./attachments.ts";

const InkSchema = Type.Union([
  Type.Literal("red"),
  Type.Literal("yellow"),
  Type.Literal("green"),
  Type.Literal("blue"),
  Type.Literal("white"),
]);

const PreparedImageSchema = Type.Object({
  uri: Type.String(),
  image: Type.Object({ kind: Type.Literal("image"), mime: Type.String(), data: Type.String() }),
});

const SpotSchema = Type.Object({ x: Type.Number(), y: Type.Number() });

const MarkSchema = Type.Union([
  Type.Object({
    kind: Type.Literal("point"),
    number: Type.Number(),
    x: Type.Number(),
    y: Type.Number(),
    comment: Type.String(),
  }),
  Type.Object({
    kind: Type.Literal("stroke"),
    ink: InkSchema,
    points: Type.Array(SpotSchema),
  }),
]);

const StagedPhotoSchema = Type.Object({
  id: Type.String(),
  source: Type.Optional(Type.String()),
  original: PreparedImageSchema,
  markup: Type.Optional(Type.Object({ drawn: PreparedImageSchema, marks: Type.Array(MarkSchema) })),
});

const StagedPhotosSchema = Type.Array(StagedPhotoSchema);

/** A place on a photo, as fractions of its width and height. */
export type Spot = Static<typeof SpotSchema>;

/** A numbered point with a comment, or a drawn stroke, on a staged photo. */
export type Mark = Static<typeof MarkSchema>;

export type PointMark = Extract<Mark, { kind: "point" }>;

/**
 * A photo in the composer, with the markup drawn on it, if any. `source` is the library photo it
 * came from, which marks that photo as chosen in the tray and the grid.
 */
export type StagedPhoto = Static<typeof StagedPhotoSchema>;

let lastParse: { readonly text: string; readonly photos: readonly StagedPhoto[] } | undefined;

/**
 * The staged photos `text` holds, or none when it is missing or unreadable. The text carries each
 * photo's data, so the last one read is kept: the composer asks again on every keystroke.
 */
export function parseStagedPhotos(text: string | undefined): readonly StagedPhoto[] {
  if (text === undefined) return [];

  if (lastParse?.text === text) return lastParse.photos;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const photos = Value.Check(StagedPhotosSchema, value) ? value : [];
  lastParse = { text, photos };

  return photos;
}

/** The image a staged photo sends: its markup when drawn on, else the photo itself. */
export function sentImage(photo: StagedPhoto): PreparedImage {
  return photo.markup?.drawn ?? photo.original;
}

/** The image parts a message's photos add, in the strip's order. */
export function photoParts(photos: readonly StagedPhoto[]): DraftPart[] {
  return photos.map((photo) => sentImage(photo).image);
}

/** One text part per photo with markup comments, which follow every attachment. */
export function commentParts(photos: readonly StagedPhoto[]): DraftPart[] {
  return photos.flatMap((photo) => {
    const comments = markupComments(photo.markup?.marks ?? []);

    return comments === undefined ? [] : [{ kind: "text" as const, text: comments }];
  });
}

function markupComments(marks: readonly Mark[]): string | undefined {
  const lines = marks
    .filter((mark): mark is PointMark => mark.kind === "point" && mark.comment.trim() !== "")
    .map(
      (point) =>
        `${String(point.number)}) at ${percent(point.x)}%,${percent(point.y)}%: ${point.comment}`,
    );

  return lines.length === 0 ? undefined : `Photo annotations:\n${lines.join("\n")}`;
}

function percent(fraction: number): string {
  return String(Math.round(fraction * 100));
}
