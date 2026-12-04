import type { Mark, PointMark, Spot } from "../media/staged-photos.ts";
import type { MarkupInk } from "../ui/theme.ts";

/** The marks being drawn on one photo, and the point whose comment is open. */
export interface Markup {
  readonly marks: readonly Mark[];
  readonly selected: number | undefined;
}

export type MarkupAction =
  | { readonly kind: "draw"; readonly ink: MarkupInk; readonly points: readonly Spot[] }
  | { readonly kind: "place"; readonly spot: Spot }
  | { readonly kind: "select"; readonly number: number | undefined }
  | { readonly kind: "move"; readonly number: number; readonly spot: Spot }
  | { readonly kind: "comment"; readonly number: number; readonly comment: string }
  | { readonly kind: "undo" };

/** How far a point moves for one accessibility nudge, as a fraction of the photo. */
export const NUDGE = 0.05;

export function markupReducer(markup: Markup, action: MarkupAction): Markup {
  switch (action.kind) {
    case "draw":
      return {
        ...markup,
        marks: [...markup.marks, { kind: "stroke", ink: action.ink, points: [...action.points] }],
      };
    case "place": {
      const number = nextNumber(markup.marks);
      const point: PointMark = { kind: "point", number, ...clamp(action.spot), comment: "" };

      return { marks: [...markup.marks, point], selected: number };
    }
    case "select":
      return { ...markup, selected: action.number };
    case "move":
      return {
        ...markup,
        marks: updatePoint(markup.marks, action.number, (point) => ({
          ...point,
          ...clamp(action.spot),
        })),
      };
    case "comment":
      return {
        ...markup,
        marks: updatePoint(markup.marks, action.number, (point) => ({
          ...point,
          comment: action.comment,
        })),
      };
    case "undo": {
      const last = markup.marks.at(-1);
      const unselect = last?.kind === "point" && last.number === markup.selected;

      return { marks: markup.marks.slice(0, -1), selected: unselect ? undefined : markup.selected };
    }
    default: {
      const exhaustive: never = action;

      return exhaustive;
    }
  }
}

export function pointMarks(marks: readonly Mark[]): readonly PointMark[] {
  return marks.filter((mark): mark is PointMark => mark.kind === "point");
}

/** The point nearest `spot` within `reach` points on a photo of `size`, if any. */
export function nearestPoint(
  marks: readonly Mark[],
  spot: Spot,
  size: { width: number; height: number },
  reach: number,
): PointMark | undefined {
  const distance = (point: PointMark) =>
    Math.hypot((point.x - spot.x) * size.width, (point.y - spot.y) * size.height);

  return pointMarks(marks)
    .filter((point) => distance(point) <= reach)
    .toSorted((first, second) => distance(first) - distance(second))[0];
}

/** Marks as saved: comments trimmed. */
export function savedMarks(marks: readonly Mark[]): Mark[] {
  return marks.map((mark) =>
    mark.kind === "point" ? { ...mark, comment: mark.comment.trim() } : mark,
  );
}

function nextNumber(marks: readonly Mark[]): number {
  return Math.max(0, ...pointMarks(marks).map((point) => point.number)) + 1;
}

function updatePoint(
  marks: readonly Mark[],
  number: number,
  change: (point: PointMark) => PointMark,
): readonly Mark[] {
  return marks.map((mark) =>
    mark.kind === "point" && mark.number === number ? change(mark) : mark,
  );
}

function clamp(spot: Spot): Spot {
  return { x: Math.min(1, Math.max(0, spot.x)), y: Math.min(1, Math.max(0, spot.y)) };
}
