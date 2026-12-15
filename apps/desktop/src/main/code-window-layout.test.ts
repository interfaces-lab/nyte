import { describe, expect, test } from "vitest";
import {
  besideBounds,
  CASCADE_OFFSET,
  cascadeBounds,
  fitBounds,
  insideRect,
  tearOffBounds,
} from "./code-window-layout.ts";
import type { Rect } from "./code-window-layout.ts";

const PRIMARY: Rect = { x: 0, y: 25, width: 1920, height: 1055 };
const LEFT_MONITOR: Rect = { x: -1440, y: 0, width: 1440, height: 900 };

describe("window-layout", () => {
  test("insideRect includes edges, handles negative displays, and rejects empty rects", () => {
    const rect: Rect = { x: 100, y: 200, width: 800, height: 600 };

    expect(insideRect({ x: 100, y: 200 }, rect)).toBe(true);
    expect(insideRect({ x: 900, y: 800 }, rect)).toBe(true);
    expect(insideRect({ x: 99, y: 400 }, rect)).toBe(false);
    expect(insideRect({ x: -1440, y: 0 }, LEFT_MONITOR)).toBe(true);
    expect(insideRect({ x: 10, y: 10 }, { x: 10, y: 10, width: 0, height: 100 })).toBe(false);
  });

  test("fitBounds clamps overflow, shrinks oversized windows, rounds, and handles negative monitors", () => {
    expect(fitBounds({ x: -200, y: -40, width: 1280, height: 820 }, PRIMARY)).toEqual({
      x: 0,
      y: 25,
      width: 1280,
      height: 820,
    });
    expect(fitBounds({ x: 1500, y: 900, width: 1280, height: 820 }, PRIMARY)).toEqual({
      x: 640,
      y: 260,
      width: 1280,
      height: 820,
    });
    expect(
      fitBounds(
        { x: 300, y: 300, width: 1600, height: 1000 },
        { x: 0, y: 25, width: 1200, height: 700 },
      ),
    ).toEqual({ x: 0, y: 25, width: 1200, height: 700 });
    expect(fitBounds({ x: -1600, y: 500.4, width: 1000.6, height: 600 }, LEFT_MONITOR)).toEqual({
      x: -1440,
      y: 300,
      width: 1001,
      height: 600,
    });
  });

  test("tearOffBounds aligns under cursor grab offset and clamps onto the target display", () => {
    expect(
      tearOffBounds({ x: 600, y: 300 }, { x: 120, y: 18 }, { width: 1000, height: 700 }, PRIMARY),
    ).toEqual({ x: 480, y: 282, width: 1000, height: 700 });
    expect(
      tearOffBounds(
        { x: -1400, y: 10 },
        { x: 140, y: 22 },
        { width: 1100, height: 750 },
        LEFT_MONITOR,
      ),
    ).toEqual({ x: -1440, y: 0, width: 1100, height: 750 });
  });

  test("cascadeBounds offsets by CASCADE_OFFSET and clamps at display edge", () => {
    expect(cascadeBounds({ x: 100, y: 60, width: 1280, height: 820 }, PRIMARY)).toEqual({
      x: 100 + CASCADE_OFFSET,
      y: 60 + CASCADE_OFFSET,
      width: 1280,
      height: 820,
    });
    expect(cascadeBounds({ x: 630, y: 250, width: 1280, height: 820 }, PRIMARY)).toEqual({
      x: 640,
      y: 260,
      width: 1280,
      height: 820,
    });
  });
});

const display = { x: 0, y: 0, width: 2000, height: 1000 };

describe("where Nyte Code opens beside the window that asked for it", () => {
  test("to the right when there is room, as tall as the window and no wider", () => {
    expect(besideBounds({ x: 0, y: 50, width: 900, height: 800 }, display, 720)).toEqual({
      x: 900,
      y: 50,
      width: 900,
      height: 800,
    });
  });

  test("to the left when only that side has room", () => {
    expect(besideBounds({ x: 1000, y: 0, width: 1000, height: 1000 }, display, 720)).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 1000,
    });
  });

  test("cascaded over the window when neither side has room", () => {
    expect(besideBounds({ x: 100, y: 100, width: 1800, height: 800 }, display, 720)).toEqual({
      x: 128,
      y: 128,
      width: 1800,
      height: 800,
    });
  });
});
