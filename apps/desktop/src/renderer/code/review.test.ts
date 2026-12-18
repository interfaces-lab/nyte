import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "agents' edits draw inline in the editor, and Keep, Undo and a comment reach the server and the chat",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(new URL("./review.browser-test.tsx", import.meta.url));

    expect(output.startsWith("{"), output).toBe(true);
    const result: unknown = JSON.parse(output);

    expect(result).toMatchObject({
      tintedRow: true,
      tintedGutter: true,
      tintedRemovedGutter: true,
      tintedPureRemovedGutter: true,
      removedBlock: ["const line5 = 5;", "const line20 = 20;const line21 = 21;"],
      status: true,
      actionsAtHunkTop: true,
      actionsOnTheRight: true,
      fileBarLabel: "Edit 1 of 2",
      keptPlainAgain: true,
      typedInBox: "put them back",
      editorUntouched: true,
      save: 1,
    });
    expect(result).toHaveProperty("tab", [expect.stringContaining("2 to review")]);
    expect(result).toHaveProperty("keep", [
      {
        folder: "/tmp/nyte-review-test",
        path: "src/edit.ts",
        version: 3,
        base: expect.stringContaining("const line5 = 50;\nconst added = true;\nconst line6 = 6;"),
      },
    ]);
    expect(result).toHaveProperty("added", [
      {
        kind: "excerpt",
        source: {
          kind: "diff",
          path: "/tmp/nyte-review-test/src/edit.ts",
          side: "old",
          start: 21,
          end: 22,
          comment: "put them back",
        },
        text: "const line20 = 20;\nconst line21 = 21;",
      },
    ]);
    expect(result).toHaveProperty("change", [
      expect.objectContaining({
        path: "src/edit.ts",
        changes: [
          {
            range: { start: { line: 20, character: 0 }, end: { line: 20, character: 0 } },
            text: "const line20 = 20;\nconst line21 = 21;\n",
          },
        ],
      }),
    ]);
  },
);
