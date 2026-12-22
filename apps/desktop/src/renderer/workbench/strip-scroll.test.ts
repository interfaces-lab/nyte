import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

const LEFT = "linear-gradient(to right, clear, rgb(0, 0, 0) 24px)";

const RIGHT = "linear-gradient(to left, clear, rgb(0, 0, 0) 24px)";

const BOTH =
  "linear-gradient(to right, clear, rgb(0, 0, 0) 24px, rgb(0, 0, 0) calc(100% - 24px), clear)";

test(
  "tabs that don't fit scroll, the selected one always shows whole, and only cut edges fade",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(new URL("./strip-scroll.browser-test.tsx", import.meta.url));

    expect(output.startsWith("{"), output).toBe(true);

    expect(JSON.parse(output)).toEqual({
      last: { whole: true, fade: LEFT },
      first: { whole: true, fade: RIGHT },
      narrowed: { whole: true, fade: BOTH },
      wheeled: 60,
      roomy: { whole: true, fade: "none" },
    });
  },
);
