import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("the tray draws a segmented progress bar, fades a long question under Show More, and moves a pointer with the arrow keys", async () => {
  const output = await testRenderer<{
    readonly expanded: { readonly lines: number; readonly toggle: { readonly line: number } };
  }>(new URL("./question-card.browser-test.tsx", import.meta.url));

  expect(output.expanded.lines).toBeGreaterThan(4);
  expect(output.expanded.toggle.line).toBeGreaterThan(output.expanded.lines);
  expect(output).toEqual({
    steps: {
      hit: [
        [16, 24],
        [16, 24],
        [16, 24],
      ],
      bars: [
        [16, 4],
        [16, 4],
        [16, 4],
      ],
      gaps: [2, 2],
      current: ["step", null, null],
      distinct: 2,
    },
    long: {
      lines: 4,
      faded: true,
      blurred: "blur(2px)",
      toggle: { label: "Show More", line: 4, aligned: true },
    },
    expanded: {
      lines: expect.any(Number),
      faded: false,
      blurred: "none",
      toggle: { label: "Show Less", line: expect.any(Number), aligned: true },
    },
    short: { lines: 1, faded: false, blurred: "none", toggle: null },
    pointer: {
      pointed: { focused: true, filled: true, picked: false },
      reachedTyped: true,
      typed: "x",
      typedPicked: true,
      typedFilled: true,
    },
  });
});
