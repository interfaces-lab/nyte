import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { PreparedImage } from "./attachments.ts";

const InkSchema = Type.Union([
  Type.Literal("red"),
  Type.Literal("yellow"),
  Type.Literal("green"),
  Type.Literal("blue"),
  Type.Literal("white"),
]);

const PreparedImageSchema = Type.Object({ uri: Type.String() });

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
 * The staged photos `text` holds, or none when it is missing or unreadable. The composer asks again
 * on every keystroke, so the last one read is kept.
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

/** Every file this app keeps for a staged photo: the photo, and its markup when drawn on. */
export function photoCopies(photo: StagedPhoto): readonly string[] {
  return photo.markup === undefined
    ? [photo.original.uri]
    : [photo.original.uri, photo.markup.drawn.uri];
}

/**
 * The comments on a photo's numbered points, headed by the name the photo is sent under, or
 * nothing when it has none.
 */
export function markupNotes(photo: StagedPhoto, name: string): string | undefined {
  const marks = photo.markup?.marks ?? [];
  const lines = marks
    .filter((mark): mark is PointMark => mark.kind === "point" && mark.comment.trim() !== "")
    .map(
      (point) =>
        `${String(point.number)}) at ${percent(point.x)}%,${percent(point.y)}%: ${point.comment}`,
    );

  return lines.length === 0 ? undefined : `Annotations on ${name}:\n${lines.join("\n")}`;
}

function percent(fraction: number): string {
  return String(Math.round(fraction * 100));
}
