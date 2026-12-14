import { expect, test } from "vitest";
import { moveStripDrag, readMoveStep, slideDistance } from "./strip-drag.ts";
import type { StripDrag } from "./strip-drag.ts";

const start: StripDrag = {
  slot: "a",
  order: ["a", "b", "c"],
  lefts: new Map([
    ["a", 0],
    ["b", 100],
    ["c", 200],
  ]),
  widths: new Map([
    ["a", 100],
    ["b", 100],
    ["c", 100],
  ]),
  gap: 0,
  grabAt: 50,
  offset: 0,
  from: 0,
  target: 0,
  out: false,
};

test("a dragged tab passes a neighbour once it covers its middle, and the neighbour slides aside", () => {
  expect(moveStripDrag(start, 90, false).target).toBe(0);

  const past = moveStripDrag(start, 110, false);

  expect(past.target).toBe(1);
  expect(slideDistance(past, "b")).toBe(-100);
  expect(slideDistance(past, "c")).toBe(0);
  expect(slideDistance(past, "a")).toBe(60);
});

test("the dragged tab stays within the strip, and a drag out of it lands nowhere", () => {
  expect(moveStripDrag(start, 900, false)).toMatchObject({ offset: 200, target: 2 });
  expect(moveStripDrag(start, 900, true)).toMatchObject({ target: 0, out: true });
});

test("Alt+Shift with an arrow is one step, mirrored in a right-to-left strip", () => {
  const key = { altKey: true, shiftKey: true, ctrlKey: false, metaKey: false };

  expect(readMoveStep({ ...key, key: "ArrowRight" })).toBe(1);
  expect(readMoveStep({ ...key, key: "ArrowRight" }, true)).toBe(-1);
  expect(readMoveStep({ ...key, key: "ArrowRight", shiftKey: false })).toBe(0);
});
