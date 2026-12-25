import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a Markdown file opens as a document, and its edits carry across to the source and back", async () => {
  const output = await testRenderer(new URL("./markdown-view.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    heading: "Notes",
    wrapWhileTyping: "stable",
    sourceGone: true,
    server: "# Notes\n\nZero One two\n",
  });
});
