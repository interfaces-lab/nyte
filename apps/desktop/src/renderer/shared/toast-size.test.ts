import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("toasts are glass and one size, and a long one scrolls under the pointer", async () => {
  expect(await testRenderer(new URL("./toast-size.browser-test.tsx", import.meta.url))).toEqual({
    sizes: ["400x74", "400x74"],
    filter: "blur(12px)",
    translucent: true,
    scrolls: true,
    gapHoldsPointer: true,
  });
});
