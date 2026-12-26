import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a comment on lines dragged in Changes follows them through a refresh and reaches the chat", async () => {
  const output = await testRenderer(new URL("./changes-comment.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    opened: "Youon lines 11–12",
    focused: true,
    survived: "say why",
    stagedState: "mixed",
    staged: ["src/edit.ts true"],
    moved: "Youon lines 41–42",
    words: "say why",
    added: [
      {
        kind: "excerpt",
        source: {
          kind: "diff",
          path: "/tmp/nyte-comment-test/src/edit.ts",
          side: "new",
          start: 41,
          end: 42,
          comment: "say why",
        },
        text: "const eleven = 110;\nconst added = true;",
      },
    ],
    fromHeader: "Youon lines 41–42",
  });
});
