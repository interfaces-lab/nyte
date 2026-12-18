import { expect, test } from "vitest";
import {
  composite,
  contrastRatio,
  formatHex,
  normalizeHex,
  oklchToRgb,
  parseHex,
  solveLightness,
  toGamut,
} from "./color.ts";

const WHITE = { l: 1, c: 0, h: 0 };

const BLACK = { l: 0, c: 0, h: 0 };

test("hex survives a round trip through OKLCH", () => {
  for (const hex of ["#000000", "#ffffff", "#3884d2", "#e2a400", "#1b1b1b", "#f7f9fd"]) {
    expect(formatHex(parseHex(hex) ?? BLACK)).toBe(hex);
  }
});

test("hex input is normalised and anything else is refused", () => {
  expect(normalizeHex("ABC")).toBe("#aabbcc");
  expect(normalizeHex(" #3884D2 ")).toBe("#3884d2");
  expect(normalizeHex("#12345")).toBeUndefined();
  expect(normalizeHex("blue")).toBeUndefined();
});

test("black on white is 21:1 and a colour against itself is 1:1", () => {
  expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 5);
  expect(contrastRatio(WHITE, WHITE)).toBe(1);
});

test("a colour sRGB can't show keeps its lightness and hue and loses chroma", () => {
  const vivid = toGamut({ l: 0.7, c: 0.4, h: 145 });

  expect(vivid.l).toBe(0.7);
  expect(vivid.h).toBe(145);
  expect(vivid.c).toBeLessThan(0.4);
  expect(oklchToRgb(vivid).every((channel) => channel >= 0 && channel <= 1)).toBe(true);
});

test("compositing blends in gamma sRGB, as the browser does", () => {
  expect(formatHex(composite(BLACK, 0.4, WHITE))).toBe("#999999");
  expect(formatHex(composite(BLACK, 0, WHITE))).toBe("#ffffff");
});

test("lightness is solved for a contrast target on either side", () => {
  const base = parseHex("#f7f9fd") ?? WHITE;
  const darker = solveLightness({ l: 0.5, c: 0.01, h: 260 }, base, 7, false);
  const lighter = solveLightness({ l: 0.5, c: 0.01, h: 260 }, BLACK, 7, true);

  expect(contrastRatio(darker, base)).toBeCloseTo(7, 2);
  expect(contrastRatio(lighter, BLACK)).toBeCloseTo(7, 2);
  expect(solveLightness(WHITE, WHITE, 30, false).l).toBe(0);
});
