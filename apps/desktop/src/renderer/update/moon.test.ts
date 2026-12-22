import { expect, test } from "vitest";
import { createMoon, FULL, INK, NEW } from "./moon.ts";

const WIDTH = 60;
const HEIGHT = 40;

function shaded(phase: number): readonly number[] {
  const pixels = new Uint32Array(WIDTH * HEIGHT);

  createMoon(WIDTH, HEIGHT).paint(pixels, phase, INK.light);

  return [...pixels];
}

const share = (pixels: readonly number[]): number =>
  pixels.filter((pixel) => pixel === INK.light.shadow).length / pixels.length;

test("a full moon leaves the whole window clear, and a new moon shades all of it", () => {
  expect(shaded(FULL).every((pixel) => pixel === 0)).toBe(true);
  expect(share(shaded(NEW))).toBe(1);
});

test("the light leaves from the right and comes back from the right", () => {
  const half = (pixels: readonly number[], right: boolean): number =>
    share(pixels.filter((_, cell) => cell % WIDTH >= WIDTH / 2 === right));
  const waning = shaded(1.5 * Math.PI);
  const waxing = shaded(0.5 * Math.PI);

  expect(half(waning, true)).toBeGreaterThan(half(waning, false));
  expect(half(waxing, false)).toBeGreaterThan(half(waxing, true));
});
