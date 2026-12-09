import { expect, test } from "vitest";
import { testRenderer } from "./renderer.ts";

test.each(["no-preference", "reduce"] as const)(
  "a single-select toggle group slides its pressed indicator with %s motion",
  { timeout: 60_000 },
  async (motion) => {
    expect(
      await testRenderer(new URL("./toggle-group.browser-test.tsx", import.meta.url), "", {
        motion,
      }),
    ).toBe("passed");
  },
);
