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

/**
 * Where an excerpt was taken from. A `diff` range names the file and the
 * lines `start` to `end` on one side of its change: `new` counts in the file
 * as it is now, `old` as it was before; a `comment` is what the owner wrote
 * about those lines, for the agent to act on. A `terminal` selection names the
 * command line its output followed, when one is known. A `browser` element
 * names the page `url` and a CSS `selector` that finds it there; a `region` is an
 * area of that page in CSS pixels from its top-left corner, and its `selector`
 * names the element at the area's centre. A `part` says it is the whole page instead: `page` is
 * what it showed, its title as the text, and `console` is the end of its console. A `comment` is
 * what the owner wrote about it, for the agent to act on. A `chat` is a side chat brought
 * back into its parent: the side chat's `session` and `title`, its conversation as the text.
 */
export type ExcerptSource = Static<typeof ExcerptSourceType>;
