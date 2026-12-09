import { expect, test } from "vitest";
import { testRenderer } from "./renderer.ts";

test.each(["no-preference", "reduce"] as const)(
  "a repeated toast bumps in front and resurfaces when buried, with %s motion",
  { timeout: 60_000 },
  async (motion) => {
    expect(
      await testRenderer(new URL("./toast-repeat.browser-test.tsx", import.meta.url), "", {
        motion,
      }),
    ).toBe("passed");
  },
);
