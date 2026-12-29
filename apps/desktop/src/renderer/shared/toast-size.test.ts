import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("toasts are glass, a title alone takes one row, and a stack takes its front toast's height", async () => {
  expect(await testRenderer(new URL("./toast-size.browser-test.tsx", import.meta.url))).toEqual({
    behindShort: ["400x44", "400x44"],
    expanded: ["400x74", "400x44", "400x74"],
    filter: "blur(12px)",
    translucent: true,
    scrolls: true,
    gapHoldsPointer: true,
  });
});
