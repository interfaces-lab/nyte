import { describe, expect, test } from "vitest";
import { boxAt, layoutGeometry } from "./geometry.ts";
import type { PaneMetrics } from "./geometry.ts";
import { CONTAINER, constant, evaluate, piecewiseCss } from "./piecewise.ts";
import { divide } from "./divide.ts";
import type { Layout, PaneSize, SplitChild } from "./tree.ts";

const METRICS: PaneMetrics = { gap: 1, min: { width: 100, height: 50 } };

function evaluateCss(value: string, size: number): number {
  const inner = value.startsWith("calc(") ? value.slice(5, -1) : value;

  return inner.split(" + ").reduce((total, term) => {
    const hinge = /^(?:(-?[\d.e-]+) \* )?max\(0px, 100cqi - (-?[\d.e-]+)px\)$/.exec(term);
    const linear = /^(-?[\d.e-]+) \* 100cqi$/.exec(term);

    if (hinge !== null) return total + Number(hinge[1] ?? 1) * Math.max(0, size - Number(hinge[2]));

    if (linear !== null) return total + Number(linear[1]) * size;

    if (term.endsWith("px")) return total + Number(term.slice(0, -2));

    throw new Error(`Unknown term: ${term}`);
  }, 0);
}

function row(...sizes: PaneSize[]): Layout<string> {
  const children = sizes.map((size, index): SplitChild<string> => ({
    node: { kind: "pane", id: `p${String(index)}`, content: `p${String(index)}` },
    size,
  }));
  const [first, second, ...rest] = children;

  if (first === undefined || second === undefined) throw new Error("A row needs two panes.");

  return {
    root: { kind: "split", id: "row", direction: "row", children: [first, second, ...rest] },
    focus: ["p0"],
    zoom: null,
  };
}

function widths(layout: Layout<string>, width: number): readonly number[] {
  const geometry = layoutGeometry(layout, METRICS);

  return [...geometry.groups.values()].map((box) =>
    Math.round(boxAt(box, { width, height: 400 }).width),
  );
}

describe("divide", () => {
  test("weighted panes share the space, and a fixed pane keeps its pixels", () => {
    expect(widths(row(1, 1), 801)).toEqual([400, 400]);
    expect(widths(row({ px: 240 }, 1), 801)).toEqual([240, 560]);
  });

  test("as the container shrinks, weighted panes stop at their minimum before a fixed pane gives way", () => {
    expect(widths(row({ px: 240 }, 1), 341)).toEqual([240, 100]);
    expect(widths(row({ px: 240 }, 1), 301)).toEqual([200, 100]);
  });

  test("below every minimum, each pane keeps a share in proportion to its minimum, never a negative box", () => {
    const shares = divide([
      { px: undefined, weight: 1, min: 100 },
      { px: undefined, weight: 3, min: 300 },
    ]);

    expect(shares.map((share) => evaluate(share, 200))).toEqual([50, 150]);
  });
});

describe("css", () => {
  test("each edge's CSS gives the same length as the model at every container size", () => {
    const geometry = layoutGeometry(row({ px: 240 }, 1, 2), METRICS);

    for (const box of geometry.groups.values()) {
      const css = piecewiseCss(box.width, "100cqi");

      for (const size of [120, 300, 450, 802, 1400]) {
        expect(evaluateCss(css, size)).toBeCloseTo(evaluate(box.width, size), 2);
      }
    }
  });

  test("a constant and the container write as plain lengths", () => {
    expect(piecewiseCss(constant(12), "100cqi")).toBe("12px");
    expect(piecewiseCss(CONTAINER, "100cqi")).toBe("calc(1 * 100cqi)");
  });
});

describe("geometry", () => {
  test("one separator sits in the gap after each child but the last", () => {
    const geometry = layoutGeometry(row(1, 1, 1), METRICS);

    expect(geometry.separators.map((separator) => [separator.split, separator.index])).toEqual([
      ["row", 0],
      ["row", 1],
    ]);
    expect(
      geometry.separators.map((separator) =>
        Math.round(boxAt(separator.box, { width: 302, height: 10 }).x),
      ),
    ).toEqual([100, 201]);
  });

  test("a collapsed child gives its space to the others and its group keeps an empty box", () => {
    const layout = row(1, 1);
    const root = layout.root;

    if (root.kind !== "split") throw new Error("A row is a split.");
    const folded: Layout<string> = {
      ...layout,
      root: { ...root, children: [root.children[0], { ...root.children[1], collapsed: true }] },
    };

    expect(widths(folded, 800)).toEqual([800, 0]);
    expect(layoutGeometry(folded, METRICS).separators).toEqual([]);
  });
});
