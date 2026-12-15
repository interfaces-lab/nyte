// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { afterEach, expect, test } from "vitest";
import { dropAt } from "./drop.ts";

afterEach(() => document.body.replaceChildren());

function gappedRow(gap: number | undefined): HTMLElement {
  const layout = document.createElement("div");

  if (gap !== undefined) layout.dataset.nyteGap = String(gap);

  for (const [index, left] of [0, 408].entries()) {
    const host = document.createElement("div");

    host.dataset.nytePane = `p${String(index)}`;
    host.dataset.nyteGroup = `g${String(index)}`;
    host.dataset.shown = "true";
    host.getBoundingClientRect = () => new DOMRect(left, 0, 400, 300);
    layout.append(host);
  }

  document.body.append(layout);

  return layout;
}

test("a point in a pane lands on its nearest edge, or its centre when the centre counts", () => {
  const layout = gappedRow(8);

  expect(dropAt(layout, { x: 30, y: 150 }, { center: true })).toEqual({
    pane: "p0",
    group: "g0",
    edge: "start",
  });
  expect(dropAt(layout, { x: 200, y: 150 }, { center: true })?.edge).toBe("center");
  expect(dropAt(layout, { x: 200, y: 120 }, { center: false })?.edge).toBe("top");
  expect(dropAt(layout, { x: 620, y: 290 }, { center: true })).toMatchObject({
    pane: "p1",
    edge: "bottom",
  });
});

test("a point in the gap between two cards lands on the nearer pane's edge, not on nothing", () => {
  const layout = gappedRow(8);

  expect(dropAt(layout, { x: 402, y: 150 }, { center: true })).toMatchObject({
    pane: "p0",
    edge: "end",
  });
  expect(dropAt(layout, { x: 406, y: 150 }, { center: true })).toMatchObject({
    pane: "p1",
    edge: "start",
  });
  expect(dropAt(layout, { x: 820, y: 150 }, { center: true })).toBeUndefined();
});

test("a layout that names no gap reaches no further than its panes", () => {
  expect(dropAt(gappedRow(undefined), { x: 402, y: 150 }, { center: true })).toBeUndefined();
});
