import { boxAt, minimumLength } from "./geometry.ts";
import type { Geometry, PaneMetrics, Separator } from "./geometry.ts";
import { findNode, listGroups, sizeWeight } from "./tree.ts";
import type { Layout, PaneSize, SplitNode } from "./tree.ts";

/**
 * What a separator drag or key does to its split: the panes beside the separator change until one
 * reaches its minimum, then the next pane on that side gives the space. Fixed panes stay in pixels
 * and weighted panes stay weights, so the result keeps the split's sizing rules.
 */

export interface Frame {
  readonly width: number;
  readonly height: number;
}

interface Span {
  readonly index: number;
  readonly length: number;
  readonly min: number;
}

export interface SeparatorSpans {
  readonly split: SplitNode<unknown>;
  /** The children that show, in order, with their length now and their minimum. */
  readonly spans: readonly Span[];
  /** The position of the child before the separator among `spans`. */
  readonly at: number;
}

export function measureSeparator<C>(
  layout: Layout<C>,
  separator: Separator,
  geometry: Geometry,
  frame: Frame,
  metrics: PaneMetrics,
): SeparatorSpans | undefined {
  const split = findNode(layout.root, separator.split);

  if (split?.kind !== "split") return undefined;
  const across = split.direction === "row";

  const spans = split.children.flatMap((child, index): Span[] => {
    if (child.collapsed === true) return [];
    const edges = listGroups(child.node).flatMap((group) => {
      const box = geometry.groups.get(group.id);

      if (box === undefined) return [];
      const at = boxAt(box, frame);
      const start = across ? at.x : at.y;

      return [{ start, end: start + (across ? at.width : at.height) }];
    });

    if (edges.length === 0) return [];
    const start = Math.min(...edges.map((edge) => edge.start));
    const length = Math.max(...edges.map((edge) => edge.end)) - start;

    return [{ index, length, min: minimumLength(child.node, split.direction, metrics) }];
  });

  const at = spans.findIndex((span) => span.index === separator.index);

  if (at < 0 || at + 1 >= spans.length) return undefined;

  return { split, spans, at };
}

/**
 * The split's sizes after moving its separator by `delta` pixels toward the end (positive) or the
 * start (negative). Movement stops where the panes on the shrinking side are all at their minimum.
 */
export function sizesAfterMove(measured: SeparatorSpans, delta: number): readonly PaneSize[] {
  const { split, spans, at } = measured;
  const beforeSide = spans.slice(0, at + 1).toReversed();
  const afterSide = spans.slice(at + 1);
  const shrinking = delta < 0 ? beforeSide : afterSide;
  const growing = (delta < 0 ? afterSide : beforeSide)[0];
  const room = (span: Span): number => Math.max(0, span.length - span.min);
  const distance = Math.min(
    Math.abs(delta),
    shrinking.reduce((sum, span) => sum + room(span), 0),
  );

  const taken = new Map<number, number>();
  let left = distance;

  for (const span of shrinking) {
    const take = Math.min(left, room(span));

    taken.set(span.index, take);
    left -= take;
  }

  const lengths = new Map(
    spans.map((span) => [
      span.index,
      span.length - (taken.get(span.index) ?? 0) + (span.index === growing?.index ? distance : 0),
    ]),
  );

  const weighted = split.children.flatMap((child, index) =>
    typeof child.size === "number" && lengths.has(index) ? [index] : [],
  );
  const weights = weighted.reduce(
    (sum, index) => sum + sizeWeight(split.children[index]?.size ?? 0),
    0,
  );
  const weightedLength = weighted.reduce((sum, index) => sum + (lengths.get(index) ?? 0), 0);

  return split.children.map((child, index): PaneSize => {
    const length = lengths.get(index);

    if (length === undefined) return child.size;

    if (typeof child.size !== "number") return { px: Math.round(length) };

    return weightedLength === 0
      ? child.size
      : (Math.max(length, weightedLength * 0.001) / weightedLength) * weights;
  });
}
