import { expect, test } from "vitest";
import { testRenderer } from "../../test/renderer.ts";

test(
  "names are painted in the theme's semantic colors, follow an edit at once, and ignore an answer an edit made stale",
  { timeout: 90_000 },
  async () => {
    const result = await testRenderer(
      new URL("./semantic-paint.browser-test.tsx", import.meta.url),
      "",
      { timeout: 60_000 },
    );

    expect(result).toBe("passed");
  },
);
