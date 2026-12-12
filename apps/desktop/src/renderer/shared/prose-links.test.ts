import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "file citations are links the keyboard reaches, and links open through the callbacks",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(new URL("./prose-links.browser-test.tsx", import.meta.url));

    expect(output.startsWith("{"), output).toBe(true);

    expect(JSON.parse(output)).toEqual({
      citations: ["a #", "a /work/notes.md"],
      focused: true,
      files: [
        { path: "/work/src/app.ts", lines: { start: 12, end: 14 } },
        { path: "/work/notes.md" },
      ],
      urls: ["https://example.com/docs"],
      hash: "",
    });
  },
);
