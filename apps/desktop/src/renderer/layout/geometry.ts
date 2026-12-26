import type { CSSProperties } from "react";
import { divide } from "./divide.ts";
import { add, CONTAINER, compose, constant, evaluate, piecewiseCss, scale } from "./piecewise.ts";
import type { Piecewise } from "./piecewise.ts";
import { findGroup, findPane, listGroups, reduceLayout, sizeWeight } from "./tree.ts";
import type { Direction, Edge, Layout, LayoutNode } from "./tree.ts";

export interface PaneMetrics {
  readonly gap: number;
  readonly min: { readonly width: number; readonly height: number };
  /** Splitting stops where a pane would fall under `min`, and the focused pane keeps it in a small window. */
  readonly strict?: boolean;
}

export interface Box {
  readonly x: Piecewise;
  readonly y: Piecewise;
  readonly width: Piecewise;
  readonly height: Piecewise;
}

export interface Separator {
  readonly split: string;
  readonly index: number;
  readonly direction: Direction;
  readonly box: Box;
}

export interface Geometry {
  readonly groups: ReadonlyMap<string, Box>;
  readonly separators: readonly Separator[];
}

interface Placed {
  readonly groups: readonly (readonly [string, Box])[];
  readonly separators: readonly Separator[];
}

export const WHOLE: Box = { x: constant(0), y: constant(0), width: CONTAINER, height: CONTAINER };

export function layoutGeometry<C>(layout: Layout<C>, metrics: PaneMetrics): Geometry {
  const first = metrics.strict === true ? layout.focus[0] : undefined;
  const placed = place(layout.root, WHOLE, metrics, first);

  return { groups: new Map(placed.groups), separators: placed.separators };
}

export function minimumLength<C>(
  node: LayoutNode<C>,
  direction: Direction,
  metrics: PaneMetrics,
): number {
  if (node.kind !== "split") return direction === "row" ? metrics.min.width : metrics.min.height;
  const shown = node.children.filter((child) => child.collapsed !== true);
  const lengths = shown.map((child) => minimumLength(child.node, direction, metrics));

  if (node.direction !== direction) return Math.max(0, ...lengths);

  return (
    lengths.reduce((sum, length) => sum + length, 0) + Math.max(0, shown.length - 1) * metrics.gap
  );
}

export type BoxStyle = Required<
  Pick<CSSProperties, "insetInlineStart" | "insetBlockStart" | "inlineSize" | "blockSize">
>;

export function boxStyle(box: Box): BoxStyle {
  const inline = snappedSpan(box.x, box.width, "100cqi");
  const block = snappedSpan(box.y, box.height, "100cqb");

  return {
    insetInlineStart: inline.start,
    insetBlockStart: block.start,
    inlineSize: inline.size,
    blockSize: block.size,
  };
}

export function boxAt(
  box: Box,
  size: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  return {
    x: evaluate(box.x, size.width),
    y: evaluate(box.y, size.height),
    width: evaluate(box.width, size.width),
    height: evaluate(box.height, size.height),
  };
}

export function layoutFits<C>(
  root: LayoutNode<C>,
  frame: { readonly width: number; readonly height: number },
  metrics: PaneMetrics,
): boolean {
  return (
    minimumLength(root, "row", metrics) <= frame.width &&
    minimumLength(root, "column", metrics) <= frame.height
  );
}

/** Whether a pane beside `target` leaves every pane at its minimum. */
export function splitFits<C>(
  layout: Layout<C>,
  target: string,
  edge: Edge,
  frame: { readonly width: number; readonly height: number },
  metrics: PaneMetrics,
): boolean {
  const content = findPane(layout, target)?.content;

  if (content === undefined) return false;
  const split = reduceLayout(
    layout,
    { kind: "open", content, place: { kind: "beside", target, edge } },
    { identify: () => undefined, newId: () => "probe", canPlace: () => true },
  );

  return layoutFits(split.root, frame, metrics);
}

export function edgeBox(box: Box, edge: Edge | "center", gap = 0): Box {
  const half = (length: Piecewise): Piecewise => add(scale(length, 0.5), constant(-gap / 2));
  const past = (start: Piecewise, length: Piecewise): Piecewise =>
    add(add(start, scale(length, 0.5)), constant(gap / 2));

  switch (edge) {
    case "center":
      return box;
    case "start":
      return { ...box, width: half(box.width) };
    case "end":
      return { ...box, x: past(box.x, box.width), width: half(box.width) };
    case "top":
      return { ...box, height: half(box.height) };
    case "bottom":
      return { ...box, y: past(box.y, box.height), height: half(box.height) };
    default: {
      const _exhaustive: never = edge;

      return _exhaustive;
    }
  }
}

function snappedSpan(start: Piecewise, length: Piecewise, extent: string) {
  const from = `round(${piecewiseCss(start, extent)}, 1px)`;
  const to = `round(${piecewiseCss(add(start, length), extent)}, 1px)`;

  return { start: from, size: `calc(${to} - ${from})` };
}

function place<C>(
  node: LayoutNode<C>,
  box: Box,
  metrics: PaneMetrics,
  first: string | undefined,
): Placed {
  if (node.kind !== "split") return { groups: [[node.id, box]], separators: [] };
  const across = node.direction === "row";
  const start = across ? box.x : box.y;
  const extent = across ? box.width : box.height;
  const shown = node.children.flatMap((child, index) =>
    child.collapsed === true ? [] : [{ child, index }],
  );

  const entries =
    shown.length === 0 ? node.children.map((child, index) => ({ child, index })) : shown;

  const count = entries.length - 1;
  const gap = constant(metrics.gap);
  const space = add(extent, constant(-count * metrics.gap));

  const leading =
    first === undefined
      ? -1
      : entries.findIndex(({ child }) => findGroup(child.node, first) !== undefined);

  const shares = divide(
    entries.map(({ child }) => ({
      px: shown.length === 0 || typeof child.size === "number" ? undefined : child.size.px,
      weight: shown.length === 0 ? 1 : sizeWeight(child.size),
      min: minimumLength(child.node, node.direction, metrics),
    })),
    leading === -1 ? undefined : leading,
  );

  const lengths = shares.map((share) => compose(share, space));

  const along = (at: Piecewise, length: Piecewise): Box =>
    across ? { ...box, x: at, width: length } : { ...box, y: at, height: length };

  const laid = entries.reduce(
    (state: { readonly offset: Piecewise; readonly placed: Placed }, entry, order) => {
      const last = order === count;

      const length = last
        ? add(add(start, extent), scale(state.offset, -1))
        : (lengths[order] ?? constant(0));

      const child = place(entry.child.node, along(state.offset, length), metrics, first);
      const inner: Placed = {
        groups: [...state.placed.groups, ...child.groups],
        separators: [...state.placed.separators, ...child.separators],
      };
      const end = add(state.offset, length);

      if (last) return { offset: end, placed: inner };

      const separator: Separator = {
        split: node.id,
        index: entry.index,
        direction: node.direction,
        box: along(end, gap),
      };

      return {
        offset: add(end, gap),
        placed: { groups: inner.groups, separators: [...inner.separators, separator] },
      };
    },
    { offset: start, placed: { groups: [], separators: [] } },
  );

  const folded = node.children.flatMap((child) =>
    child.collapsed === true && shown.length > 0
      ? listGroups(child.node).map((group): readonly [string, Box] => [
          group.id,
          along(start, constant(0)),
        ])
      : [],
  );

  return { groups: [...laid.placed.groups, ...folded], separators: laid.placed.separators };
}
