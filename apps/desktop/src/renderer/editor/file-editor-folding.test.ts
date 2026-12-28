import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("the main window's editor folds a range from its gutter, and a find match inside opens it", async () => {
  const output = await testRenderer(
    new URL("./file-editor-folding.browser-test.tsx", import.meta.url),
  );

  expect(output).toEqual({
    folded: [1, 2, 3, 7, 8, 9, 10],
    opened: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  });
});
