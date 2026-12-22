import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

interface Motion {
  readonly from: number;
  readonly to: number;
  readonly frames: number;
  readonly explorer: string;
}

test("the editor card's edge, and the tabs and terminal in it, travel with the sidebar as it hides and shows", async () => {
  const { hide, show } = await testRenderer<Record<"hide" | "show", Motion>>(
    new URL("./sidebar-motion.browser-test.tsx", import.meta.url),
    "no-preference",
  );

  expect(hide.to).toBeLessThan(hide.from);
  expect(show.to).toBe(hide.from);
  expect([hide.frames, show.frames].every((frames) => frames > 3)).toBe(true);
  expect([hide.explorer, show.explorer]).toEqual(["hidden", "visible"]);
});
