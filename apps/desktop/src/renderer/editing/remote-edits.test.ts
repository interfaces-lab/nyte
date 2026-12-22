import { TextDocument } from "@nyte-ai/ui/diffs/edit";
import { describe, expect, test } from "vitest";
import { fakeEditor } from "./fake-editor.ts";
import { applyRemoteEdits, mergeText, simultaneousEdits } from "./remote-edits.ts";

const at = (line: number, start: number, end = start) => ({
  start: { line, character: start },
  end: { line, character: end },
});

function sequentially(
  text: string,
  edits: readonly { range?: ReturnType<typeof at>; text: string }[],
) {
  const document = new TextDocument("file:///repo/a.ts", text);

  for (const edit of edits) {
    if (edit.range !== undefined) document.applyEdits([{ range: edit.range, newText: edit.text }]);
  }

  return document.getText();
}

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
    expect(document.getText()).toBe(sequentially(text, rename));
    expect(document.getText()).toBe("let total = 1;\ntotal = total + 1;\n");
  });

  test("one undo takes the batched change back", () => {
    const document = new TextDocument("file:///repo/a.ts", text);

    document.applyEdits([...(simultaneousEdits(rename) ?? [])]);
    document.undo();
    expect(document.getText()).toBe(text);
  });

  test("keeps an edit that ends where the one ahead of it starts", () => {
    const edits = [
      { range: at(0, 9), text: "Total" },
      { range: at(0, 4, 9), text: "my" },
    ];
    const document = new TextDocument("file:///repo/a.ts", text);

    document.applyEdits([...(simultaneousEdits(edits) ?? [])]);
    expect(document.getText()).toBe(sequentially(text, edits));
  });

  test("leaves edits that must apply one after another, or a whole text, to apply one by one", () => {
    expect(
      simultaneousEdits([
        { range: at(0, 0), text: "a" },
        { range: at(1, 0), text: "b" },
      ]),
    ).toBeUndefined();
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
    expect(simultaneousEdits([])).toEqual([]);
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
});

test.each([
  ["edits to different lines", "a\nb\nc\n", "A\nb\nc\n", "a\nb\nC\n", "A\nb\nC\n"],
  ["both edit one line", "a\nb\nc\n", "mine\nb\nc\n", "theirs\nb\nC\n", "mine\nb\nC\n"],
  ["one deletes what the other keeps", "a\nb\nc\n", "a\nc\n", "a\nb\nc\nd\n", "a\nc\nd\n"],
  ["the same edit twice", "a\n", "a\nb\n", "a\nb\n", "a\nb\n"],
  ["no last line break", "a\nb", "a\nb!", "A\nb", "A\nb!"],
  [
    "Windows line breaks",
    "a\r\nb\r\nc\r\n",
    "A\r\nb\r\nc\r\n",
    "a\r\nb\r\nC\r\n",
    "A\r\nb\r\nC\r\n",
  ],
])("mergeText: %s", (_name, base, mine, theirs, merged) => {
  expect(mergeText(base, mine, theirs)).toBe(merged);
});
