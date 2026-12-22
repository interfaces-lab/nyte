import { Type } from "typebox";
import type { Static } from "typebox";

export const ExcerptSourceType = Type.Union([
  Type.Object({
    kind: Type.Literal("diff"),
    path: Type.String(),
    side: Type.Enum(["old", "new"]),
    start: Type.Number(),
    end: Type.Number(),
    comment: Type.Optional(Type.String()),
  }),
  Type.Object({ kind: Type.Literal("terminal"), command: Type.Optional(Type.String()) }),
  Type.Object({
    kind: Type.Literal("browser"),
    url: Type.String(),
    selector: Type.String(),
    part: Type.Optional(Type.Enum(["page", "console"])),
    comment: Type.Optional(Type.String()),
    region: Type.Optional(
      Type.Object({
        x: Type.Number(),
        y: Type.Number(),
        width: Type.Number(),
        height: Type.Number(),
      }),
    ),
  }),
  Type.Object({ kind: Type.Literal("chat"), session: Type.String(), title: Type.String() }),
  Type.Object({
    kind: Type.Literal("design"),
    path: Type.String(),
    frame: Type.Union([Type.String(), Type.Null()]),
    start: Type.Integer({ minimum: 0 }),
    end: Type.Integer({ minimum: 0 }),
  }),
]);

export type ExcerptSource = Static<typeof ExcerptSourceType>;
