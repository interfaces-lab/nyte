import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("markup keys leave the aspect alone, an undo outlasts the wheel, and a grabbed crop handle stays put", async () => {
  expect(
    await testRenderer(
      new URL("./image-viewer.browser-test.tsx", import.meta.url),
      "no-preference",
    ),
  ).toEqual({
    shortcut: { ink: "Ink and Size, Green", aspect: "Free", cropped: false },
    wheel: { zoomed: true, undone: true },
    frozen: true,
  });
});
