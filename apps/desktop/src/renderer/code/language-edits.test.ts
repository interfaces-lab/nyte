import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "typing `>` closes a JSX tag, and a rename language.apply carries out lands in the editor as one undo step",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(
      new URL("./language-edits.browser-test.tsx", import.meta.url),
    );

    expect(output.startsWith("{"), output).toBe(true);
    expect(JSON.parse(output)).toEqual({
      closed: "const view = <p>x</p>;",
      autoInsert: [
        {
          _vs_textDocument: { uri: "file:///tmp/nyte-language-edits-test/src/view.tsx" },
          _vs_position: { line: 0, character: 16 },
          _vs_ch: ">",
          _vs_options: { tabSize: 2, insertSpaces: true },
        },
      ],
      prepareRename: [
        {
          textDocument: { uri: "file:///tmp/nyte-language-edits-test/src/view.tsx" },
          position: { line: 1, character: 14 },
        },
      ],
      renamed: ["let total = 1;", "total = total + 1;"],
      applied: [
        {
          changes: {
            "file:///tmp/nyte-language-edits-test/src/view.tsx": [
              { range: span(1, 4, 9), newText: "total" },
              { range: span(2, 0, 5), newText: "total" },
              { range: span(2, 8, 13), newText: "total" },
            ],
          },
        },
      ],
      undone: ["const view = <p>x</p>;", "let count = 1;", "count = count + 1;"],
    });
  },
);

function span(line: number, start: number, end: number) {
  return { start: { line, character: start }, end: { line, character: end } };
}
