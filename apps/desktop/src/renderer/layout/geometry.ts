import type { CSSProperties } from "react";
import { divide } from "./divide.ts";
import { add, CONTAINER, compose, constant, evaluate, piecewiseCss, scale } from "./piecewise.ts";
import type { Piecewise } from "./piecewise.ts";
import { listGroups, sizeWeight } from "./tree.ts";
import type { Direction, Edge, Layout, LayoutNode } from "./tree.ts";

/**
 * Where each group and separator sits, as functions of the container's size. Every edge is a
 * piecewise-linear function that CSS writes as one `calc()` of the container query units, so a
 * window resize runs no script and renders no pane.
 */

export interface PaneMetrics {
  /** The space between two children of a split, in pixels. */
  readonly gap: number;
  /** The smallest box a group takes before the split shares a shortage. */
  readonly min: { readonly width: number; readonly height: number };
}

export interface Box {
  readonly x: Piecewise;
  readonly y: Piecewise;
  readonly width: Piecewise;
  readonly height: Piecewise;
}

export interface Separator {
  readonly split: string;
  /** The separator after the child at this index among the split's children. */
  readonly index: number;
  readonly direction: Direction;
  readonly box: Box;
}

export interface Geometry {
  /** A box for each group that shows, by group ID. */
  readonly groups: ReadonlyMap<string, Box>;
  readonly separators: readonly Separator[];
}

interface Placed {
  readonly groups: readonly (readonly [string, Box])[];
  readonly separators: readonly Separator[];
}

export const WHOLE: Box = { x: constant(0), y: constant(0), width: CONTAINER, height: CONTAINER };

export function layoutGeometry<C>(layout: Layout<C>, metrics: PaneMetrics): Geometry {
  const placed = place(layout.root, WHOLE, metrics);

  return { groups: new Map(placed.groups), separators: placed.separators };
}

/** The smallest length a node takes along a direction before its groups go below their minimum. */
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

/** A box as logical CSS insets and sizes, each edge rounded to a whole pixel so hairlines stay sharp. */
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

/** A box at a container size, in pixels, for hit tests and keyboard steps. */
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

/** Whether every group of a layout keeps its minimum size in a frame of this size. */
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

/**
 * The box a drop on one of a group's edges would take, or the whole box for a drop in its centre:
 * half the group, less half the `gap` that would part the two panes.
 */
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

function place<C>(node: LayoutNode<C>, box: Box, metrics: PaneMetrics): Placed {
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

  const shares = divide(
    entries.map(({ child }) => ({
      px: shown.length === 0 || typeof child.size === "number" ? undefined : child.size.px,
      weight: shown.length === 0 ? 1 : sizeWeight(child.size),
      min: minimumLength(child.node, node.direction, metrics),
    })),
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

      const child = place(entry.child.node, along(state.offset, length), metrics);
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
