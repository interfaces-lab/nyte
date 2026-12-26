import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a long diff draws only the lines in view, and follows its file where it was scrolled", async () => {
  const output = await testRenderer(
    new URL("./diff-document.browser-test.tsx", import.meta.url),
    "no-preference",
  );

  expect(output).toEqual({
    comparedWith: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    drawnAtOnce: true,
    showsLineThere: true,
    keepsItsPlace: true,
    showsTheEdit: true,
    saysItIsUnchanged: true,
  });
});
