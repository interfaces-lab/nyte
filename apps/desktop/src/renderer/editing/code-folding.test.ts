import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a range the language server offers folds from the gutter, a key or the command menu, and opens for the caret, a find match or a press", async () => {
  const output = await testRenderer(new URL("./code-folding.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    controls: [1, 4, 10, 14, 19, 21, 22, 32],
    title: "Fold (⌥⌘[)",
    folded: {
      shown: [18, 19, 27, 28],
      placeholders: [19],
      title: "Unfold (⌥⌘])",
      hiddenMarkers: 0,
    },
    marked: { errorDiffers: true, matchDiffers: true },
    below: 27,
    innermost: { placeholders: [22], caret: 22 },
    caretAfterFold: 19,
    all: [1, 4, 10, 14, 32, 37],
    wentTo: { placeholders: [4, 10, 32, 37], caret: 23 },
  });
});
