import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "a Markdown file opens as a document, and its edits carry across to the source and back",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(new URL("./markdown-view.browser-test.tsx", import.meta.url));

    expect(output.startsWith("{"), output).toBe(true);
    expect(JSON.parse(output)).toEqual({
      heading: "Notes",
      opensAs: "Document",
      afterShortcut: "Source",
      sourceGone: true,
      afterClick: "Document",
      server: "# Notes\n\nZero One two\n",
    });
  },
);
