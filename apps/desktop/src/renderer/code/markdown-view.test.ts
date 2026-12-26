import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a Markdown file opens as a document with its bullets and numbers, keeps its caret through another window's change, its edits carry across to the source and back, and typing in the find bar finds", async () => {
  const output = await testRenderer(new URL("./markdown-view.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    heading: "Notes",
    wrapWhileTyping: "stable",
    markers: [
      ["none", '""'],
      ["decimal", "none"],
      ["none", "none"],
    ],
    found: "two",
    sourceGone: true,
    server: "# Notes\n\nZero One two!\n\nBelow\n\n- a\n\n1. first\n\n- [ ] task\n",
  });
});
