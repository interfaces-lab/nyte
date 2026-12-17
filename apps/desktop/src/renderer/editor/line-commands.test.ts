import { TextDocument } from "@nyte-ai/ui/diffs/edit";
import type { EditorSelection } from "@nyte-ai/ui/diffs/edit";
import { describe, expect, test } from "vitest";
import {
  addCaretPerSelectedLine,
  cloneCarets,
  deleteLines,
  joinLines,
  selectAllOccurrences,
  selectNextOccurrence,
  startNewLineBefore,
  toggleCase,
} from "./line-commands.ts";
import type { CommandEdit } from "./line-commands.ts";

function caret(line: number, character: number): EditorSelection {
  return { start: { line, character }, end: { line, character }, direction: 0 };
}

function range(
  from: readonly [number, number],
  to: readonly [number, number],
  direction: -1 | 1 = 1,
): EditorSelection {
  return {
    start: { line: from[0], character: from[1] },
    end: { line: to[0], character: to[1] },
    direction,
  };
}

function applied(text: string, command: (document: TextDocument) => CommandEdit) {
  const document = new TextDocument("file:///a.ts", text);
  const edit = command(document);

  document.applyEdits(
    edit.edits.map((change) => ({
      range: { start: document.positionAt(change.start), end: document.positionAt(change.end) },
      newText: change.text,
    })),
  );

  return { text: document.getText(), selections: edit.selections(document) };
}

describe("deleteLines", () => {
  test("takes the caret's line and keeps its column on the line that moves up", () => {
    expect(applied("one\ntwo\nthree", (document) => deleteLines(document, [caret(1, 2)]))).toEqual({
      text: "one\nthree",
      selections: [caret(1, 2)],
    });
  });

  test("the last line takes the line break before it, and the column clamps", () => {
    expect(applied("long line\nend", (document) => deleteLines(document, [caret(1, 3)]))).toEqual({
      text: "long line",
      selections: [caret(0, 3)],
    });
  });

  test("a selection ending at column 0 keeps that line", () => {
    expect(
      applied("a\nb\nc", (document) => deleteLines(document, [range([0, 0], [1, 0])])).text,
    ).toBe("b\nc");
  });
});

describe("joinLines", () => {
  test("drops the indent, puts one space between, and lands the caret at the join", () => {
    expect(applied("let x =  \n    1;", (document) => joinLines(document, [caret(0, 2)]))).toEqual({
      text: "let x = 1;",
      selections: [caret(0, 7)],
    });
  });

  test("adds no space after an opening bracket or before a closing one", () => {
    expect(
      applied("call(\n  a\n)", (document) => joinLines(document, [range([0, 0], [2, 1])])).text,
    ).toBe("call(a)");
  });
});

describe("toggleCase", () => {
  test("a bare caret takes the word under it to upper case and selects it", () => {
    expect(applied("say hello now", (document) => toggleCase(document, [caret(0, 6)]))).toEqual({
      text: "say HELLO now",
      selections: [range([0, 4], [0, 9])],
    });
  });

  test("text with no lowercase goes to lower case", () => {
    expect(applied("ABC", (document) => toggleCase(document, [range([0, 0], [0, 3])])).text).toBe(
      "abc",
    );
  });
});

test("startNewLineBefore opens a line with the caret line's indent and moves the caret onto it", () => {
  expect(applied("  a\n  b", (document) => startNewLineBefore(document, [caret(1, 1)]))).toEqual({
    text: "  a\n  \n  b",
    selections: [caret(1, 2)],
  });
});

describe("occurrences", () => {
  const document = new TextDocument("file:///a.ts", "foo foobar foo\nfoo");

  test("a whole-word chain skips a longer word and wraps to the start", () => {
    expect(
      selectNextOccurrence(
        document,
        [range([1, 0], [1, 3]), range([0, 11], [0, 14])],
        true,
      )?.selections.at(-1),
    ).toEqual(range([0, 0], [0, 3]));
    expect(
      selectNextOccurrence(document, [range([0, 0], [0, 3])], false)?.selections.at(-1),
    ).toEqual(range([0, 4], [0, 7]));
  });

  test("select all keeps the primary occurrence last", () => {
    expect(selectAllOccurrences(document, [range([0, 11], [0, 14])], true)?.selections).toEqual([
      range([0, 0], [0, 3]),
      range([1, 0], [1, 3]),
      range([0, 11], [0, 14]),
    ]);
  });
});

describe("carets", () => {
  const document = new TextDocument("file:///a.ts", "abcdef\nab\nabcdef");

  test("a caret per selected line sits at each line's end, leaving out a line ended at column 0", () => {
    expect(addCaretPerSelectedLine(document, [range([0, 2], [2, 0])])).toEqual([
      caret(0, 6),
      caret(1, 2),
    ]);
  });

  test("a clone keeps the column, clamped to the line, and none comes past the edge", () => {
    expect(cloneCarets(document, [caret(0, 5)], 1)).toEqual([caret(0, 5), caret(1, 2)]);
    expect(cloneCarets(document, [caret(0, 5)], -1)).toBeUndefined();
  });
});
