import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("the open file's tab shrinks to a narrow strip instead of being cut off", async () => {
  const { tab, track } = await testRenderer<{ tab: number; track: number }>(
    new URL("./narrow-tabs.browser-test.tsx", import.meta.url),
  );

  expect(tab).toBeLessThanOrEqual(track);
});
