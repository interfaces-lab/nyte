import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "a cited path keeps its look while the rest of its paragraph streams, and files that arrive after a reply drew cite its paths without drawing it again",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(
      new URL("./prose-citations.browser-test.tsx", import.meta.url),
      "no-preference",
    );

    expect(output.startsWith("{"), output).toBe(true);

    expect(JSON.parse(output)).toEqual({
      cited: ["file:src/app.ts", "folder:src/"],
      icons: 2,
      lostCitation: 0,
      lostIcon: 0,
      refaded: [],
      recited: ["file:src/app.ts"],
      beforeFiles: [],
      afterFiles: ["file:src/app.ts", "folder:src/"],
      codeBlocksRemoved: 0,
    });
  },
);
