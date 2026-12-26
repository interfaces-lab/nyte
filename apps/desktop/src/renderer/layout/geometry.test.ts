import { describe, expect, test } from "vitest";
import {
  boxAt,
  edgeBox,
  layoutFits,
  layoutGeometry,
  minimumLength,
  splitFits,
} from "./geometry.ts";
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

describe("cards", () => {
  const CARDS: PaneMetrics = { gap: 8, min: { width: 320, height: 200 } };

  test("the gaps between cards count toward the least a row takes", () => {
    const layout = row(1, 1, 1);

    expect(minimumLength(layout.root, "row", CARDS)).toBe(3 * 320 + 2 * 8);
    expect(minimumLength(layout.root, "column", CARDS)).toBe(200);
    expect(layoutFits(layout.root, { width: 976, height: 200 }, CARDS)).toBe(true);
    expect(layoutFits(layout.root, { width: 975, height: 200 }, CARDS)).toBe(false);
    expect(layoutFits(layout.root, { width: 976, height: 199 }, CARDS)).toBe(false);
  });

  test("two cards share what the gap leaves, and the separator is the gap", () => {
    const geometry = layoutGeometry(row(1, 1), CARDS);
    const frame = { width: 1008, height: 400 };
    const [first, second] = [...geometry.groups.values()].map((box) => boxAt(box, frame));
    const separator = geometry.separators[0];

    expect([first?.x, first?.width, second?.x, second?.width]).toEqual([0, 500, 508, 500]);
    expect(separator && boxAt(separator.box, frame)).toMatchObject({ x: 500, width: 8 });
  });

  test("a drop on an edge previews the card it would make: half the group, less half the gap", () => {
    const [box] = [...layoutGeometry(row(1, 1), CARDS).groups.values()];

    if (box === undefined) throw new Error("A row has a first group.");
    const frame = { width: 1008, height: 400 };
    const at = (edge: Parameters<typeof edgeBox>[1]) => {
      const placed = boxAt(edgeBox(box, edge, CARDS.gap), frame);

      return [placed.x, placed.y, placed.width, placed.height];
    };

    expect(at("center")).toEqual([0, 0, 500, 400]);
    expect(at("start")).toEqual([0, 0, 246, 400]);
    expect(at("end")).toEqual([254, 0, 246, 400]);
    expect(at("top")).toEqual([0, 0, 500, 196]);
    expect(at("bottom")).toEqual([0, 204, 500, 196]);
  });
});

describe("a strict layout", () => {
  const strict: PaneMetrics = { ...METRICS, strict: true };

  test("splits only where every pane keeps its minimum", () => {
    const layout = row(1, 1);

    expect(splitFits(layout, "p0", "end", { width: 302, height: 60 }, strict)).toBe(true);
    expect(splitFits(layout, "p0", "end", { width: 301, height: 60 }, strict)).toBe(false);
    expect(splitFits(layout, "p0", "bottom", { width: 301, height: 60 }, strict)).toBe(false);
    expect(splitFits(layout, "p0", "bottom", { width: 301, height: 101 }, strict)).toBe(true);
  });

  test("gives the focused pane its minimum in a window too small for all", () => {
    const layout: Layout<string> = { ...row(1, 1, 1), focus: ["p1", "p0", "p2"] };
    const at = (width: number): readonly number[] =>
      [...layoutGeometry(layout, strict).groups.values()].map((box) =>
        Math.round(boxAt(box, { width, height: 400 }).width),
      );

    expect(at(202)).toEqual([50, 100, 50]);
    expect(at(602)).toEqual([200, 200, 200]);
  });
});
