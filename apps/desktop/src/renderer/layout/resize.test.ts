import { expect, test } from "vitest";
import { boxAt, layoutGeometry } from "./geometry.ts";
import type { PaneMetrics } from "./geometry.ts";
import { measureSeparator, sizesAfterMove } from "./resize.ts";
import type { Layout, PaneSize } from "./tree.ts";

const METRICS: PaneMetrics = { gap: 0, min: { width: 100, height: 50 } };

const FRAME = { width: 600, height: 400 };

function row(...sizes: PaneSize[]): Layout<string> {
  const [a, b, c] = sizes;

  if (a === undefined || b === undefined || c === undefined) throw new Error("Three sizes.");

  return {
    root: {
      kind: "split",
      id: "row",
      direction: "row",
      children: [
        { node: { kind: "pane", id: "a", content: "a" }, size: a },
        { node: { kind: "pane", id: "b", content: "b" }, size: b },
        { node: { kind: "pane", id: "c", content: "c" }, size: c },
      ],
    },
    focus: ["a"],
    zoom: null,
  };
}

function widthsAfter(layout: Layout<string>, separator: number, delta: number): readonly number[] {
  const geometry = layoutGeometry(layout, METRICS);
  const found = geometry.separators[separator];

  if (found === undefined) throw new Error("No separator.");
  const measured = measureSeparator(layout, found, geometry, FRAME, METRICS);

  if (measured === undefined) throw new Error("Unmeasured.");
  const sizes = sizesAfterMove(measured, delta);
  const next = layout.root.kind === "split" ? layout.root : undefined;

  if (next === undefined) throw new Error("A row is a split.");
  const resized: Layout<string> = {
    ...layout,
    root: {
      ...next,
      children: [
        { ...next.children[0], size: sizes[0] ?? 1 },
        { ...next.children[1], size: sizes[1] ?? 1 },
        ...next.children
          .slice(2)
          .map((child, index) => ({ ...child, size: sizes[index + 2] ?? 1 })),
      ],
    },
  };

  return [...layoutGeometry(resized, METRICS).groups.values()].map((box) =>
    Math.round(boxAt(box, FRAME).width),
  );
}

test("a drag moves only the two panes beside the separator", () => {
  expect(widthsAfter(row(1, 1, 1), 0, 50)).toEqual([250, 150, 200]);
});

test("past the minimum of the pane beside it, the next pane on that side gives the space", () => {
  expect(widthsAfter(row(1, 1, 1), 0, 250)).toEqual([400, 100, 100]);
  expect(widthsAfter(row(1, 1, 1), 0, 900)).toEqual([400, 100, 100]);
});

test("a fixed pane stays in pixels and takes the new length", () => {
  const layout = row({ px: 200 }, 1, 1);
  const geometry = layoutGeometry(layout, METRICS);
  const separator = geometry.separators[0];

  if (separator === undefined) throw new Error("No separator.");
  const measured = measureSeparator(layout, separator, geometry, FRAME, METRICS);

  if (measured === undefined) throw new Error("Unmeasured.");

  expect(sizesAfterMove(measured, 40)[0]).toEqual({ px: 240 });
});
