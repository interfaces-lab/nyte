import { describe, expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

describe("Dialog", () => {
  test.each(["reduce", "no-preference"] as const)(
    "opens, snaps, stacks and swipes with motion %s",
    async (motion) => {
      expect(
        await testRenderer(new URL("./dialog.browser-test.tsx", import.meta.url), motion),
      ).toBe("swipe");
    },
  );
});
