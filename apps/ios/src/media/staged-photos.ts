import { Type } from "typebox";
import type { Static } from "typebox";
import { listParser } from "../store/saved.ts";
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

export type Spot = Static<typeof SpotSchema>;

export type Mark = Static<typeof MarkSchema>;

export type PointMark = Extract<Mark, { kind: "point" }>;

export type StagedPhoto = Static<typeof StagedPhotoSchema>;

export const parseStagedPhotos = listParser(StagedPhotoSchema);

export function sentImage(photo: StagedPhoto): PreparedImage {
  return photo.markup?.drawn ?? photo.original;
}

export function photoCopies(photo: StagedPhoto): readonly string[] {
  return photo.markup === undefined
    ? [photo.original.uri]
    : [photo.original.uri, photo.markup.drawn.uri];
}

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
