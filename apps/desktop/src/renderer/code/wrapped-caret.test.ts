import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "vertical arrow movement on a narrow wrapped line clamps exposed selections and keeps the goal column",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(new URL("./wrapped-caret.browser-test.tsx", import.meta.url));

    expect(output.startsWith("{"), output).toBe(true);
    expect(JSON.parse(output)).toEqual({
      wrapped: true,
      publishedOverflows: [],
      allWithinLine: true,
      lastWrappedRow: { line: 0, character: 22 },
      landedLine1: { line: 1, character: 5 },
      backToLastWrappedRow: { line: 0, character: 22 },
      returnedToRowAbove: true,
      shiftDownToLastRow: {
        anchorKept: true,
        end: { line: 0, character: 22 },
        direction: 1,
      },
      shiftDownToLine1: {
        anchorKept: true,
        end: { line: 1, character: 5 },
        direction: 1,
      },
      shiftFromClampedLastRow: {
        start: { line: 0, character: 22 },
        end: { line: 1, character: 5 },
        direction: 1,
      },
      shortLine2: { line: 2, character: 2 },
      restoredLine3: { line: 3, character: 5 },
    });
  },
);
