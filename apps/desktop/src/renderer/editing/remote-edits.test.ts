import { TextDocument } from "@nyte-ai/ui/diffs/edit";
import { describe, expect, test } from "vitest";
import { fakeEditor } from "./fake-editor.ts";
import { applyRemoteEdits, simultaneousEdits } from "./remote-edits.ts";

const at = (line: number, start: number, end = start) => ({
  start: { line, character: start },
  end: { line, character: end },
});

describe("simultaneousEdits", () => {
  const text = "let count = 1;\ncount = count + 1;\n";
  const rename = [
    { range: at(1, 8, 13), text: "total" },
    { range: at(1, 0, 5), text: "total" },
    { range: at(0, 4, 9), text: "total" },
  ];

  test("batches a rename as language.apply orders it, last in the text first, to the same text", () => {
    const batch = simultaneousEdits(rename);
    const document = new TextDocument("file:///repo/a.ts", text);

    expect(batch).toHaveLength(3);
    document.applyEdits([...(batch ?? [])]);
    expect(document.getText()).toBe("let total = 1;\ntotal = total + 1;\n");
  });

  test("keeps an edit that ends where the one ahead of it starts", () => {
    const edits = [
      { range: at(0, 9), text: "Total" },
      { range: at(0, 4, 9), text: "my" },
    ];
    const document = new TextDocument("file:///repo/a.ts", text);

    document.applyEdits([...(simultaneousEdits(edits) ?? [])]);
    expect(document.getText()).toBe("let myTotal = 1;\ncount = count + 1;\n");
  });

  test("leaves edits that must apply one after another, or a whole text, to apply one by one", () => {
    expect(
      simultaneousEdits([
        { range: at(0, 4), text: "a" },
        { range: at(0, 4), text: "b" },
      ]),
    ).toBeUndefined();
    expect(
      simultaneousEdits([
        { range: at(0, 4, 9), text: "a" },
        { range: at(0, 0, 6), text: "b" },
      ]),
    ).toBeUndefined();
    expect(simultaneousEdits([{ text: "whole" }])).toBeUndefined();
  });
});

describe("applyRemoteEdits", () => {
  test("applies a rename that reached the document as one editor edit, and others one by one", () => {
    const rename = fakeEditor("let count = 1;\ncount = count + 1;\n");
    const unordered = fakeEditor("ab\n");

    applyRemoteEdits(rename.editor, [
      { range: at(1, 8, 13), text: "total" },
      { range: at(1, 0, 5), text: "total" },
      { range: at(0, 4, 9), text: "total" },
    ]);
    applyRemoteEdits(unordered.editor, [
      { range: at(0, 0), text: "x" },
      { range: at(0, 2), text: "y" },
    ]);
    expect(rename.document.getText()).toBe("let total = 1;\ntotal = total + 1;\n");
    expect(rename.changes).toHaveLength(1);
    expect(unordered.document.getText()).toBe("xayb\n");
    expect(unordered.changes).toHaveLength(2);
  });

  test("applies an edit that spans lines as the lines it changes, so a caret between them stays", () => {
    const fake = fakeEditor("const a = 1\nconst b = 2;\nconst c = 3\n");

    applyRemoteEdits(fake.editor, [
      {
        range: { start: { line: 0, character: 11 }, end: { line: 2, character: 11 } },
        text: ";\nconst b = 2;\nconst c = 3;",
      },
    ]);

    expect(fake.editor.getText()).toBe("const a = 1;\nconst b = 2;\nconst c = 3;\n");
    expect(fake.changes.flat().map(({ range }) => [range.start.line, range.end.line])).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });
});
