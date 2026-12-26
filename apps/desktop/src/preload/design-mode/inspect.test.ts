import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("Design Mode names a colour's own token: not a translucent one, and one a layer or a condition holds", async () => {
  expect(await testRenderer(new URL("./inspect.browser-test.tsx", import.meta.url))).toEqual({
    ink: { name: "--ink", distance: 0 },
    shadow: "--shadow",
    layered: { name: "--layered", distance: 0 },
    nested: { name: "--nested", distance: 0 },
    printed: false,
  });
});
