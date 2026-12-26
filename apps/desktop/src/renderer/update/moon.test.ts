import { expect, test } from "vitest";
import { FULL, NEW, shadowAt } from "./moon.ts";

const WIDTH = 1200;
const HEIGHT = 800;

const CORNERS = [
  [0, 0],
  [WIDTH, 0],
  [0, HEIGHT],
  [WIDTH, HEIGHT],
] as const;

function shaded(phase: number, x: number, y: number): boolean {
  const shadow = shadowAt(phase, WIDTH, HEIGHT);

  return shadow !== undefined && Math.hypot(x - shadow.x, y - shadow.y) <= shadow.radius;
}

test("a full moon leaves the whole window clear, and a new moon shades all of it", () => {
  expect(shadowAt(FULL, WIDTH, HEIGHT)).toBeUndefined();
  expect(CORNERS.every(([x, y]) => shaded(NEW, x, y))).toBe(true);
  expect(CORNERS.every(([x, y]) => shaded(0, x, y))).toBe(true);
});

test("the light leaves from the right and comes back from the right", () => {
  const left = [WIDTH * 0.25, HEIGHT * 0.7] as const;
  const right = [WIDTH * 0.75, HEIGHT * 0.3] as const;

  expect(shaded(1.5 * Math.PI, ...right)).toBe(true);
  expect(shaded(1.5 * Math.PI, ...left)).toBe(false);
  expect(shaded(0.5 * Math.PI, ...left)).toBe(true);
  expect(shaded(0.5 * Math.PI, ...right)).toBe(false);
});
