import { describe, expect, test } from "vitest";
import { parseSnippet, shiftRange, SnippetSession } from "./snippet.ts";

test.each([
  ["greet(${1:name}, ${2:age})$0", "greet(name, age)", "1:name 2:age 0:"],
  [String.raw`${"$"}{1:alpha} \$1 \}`, "alpha $1 }", "1:alpha"],
  [
    "for (${1:item} of ${2:${1:item}s}) {$0} $ cost",
    "for (item of items) {} $ cost",
    "1:item 1:item 2:items 0:",
  ],
  ["console.log($1); // $1", "console.log(); // ", "1: 1:"],
  ["${1}-abc-${1:foo}", "foo-abc-foo", "1:foo 1:foo"],
  ["${1|one,two,three|}($1)", "one(one)", "1:one 1:one"],
  [String.raw`${"$"}{1|a\,b\|c\\d\e,two|}`, String.raw`a,b|c\d\e`, String.raw`1:a,b|c\d\e`],
  ["${1||}", "${1||}", ""],
  ["$TM_FILENAME-${TM_SELECTED_TEXT}-${name:value}", "--value", ""],
  ["${name:a ${1:b}}$0", "a b", "1:b 0:"],
])("the snippet %s is the text %s", (source, text, stops) => {
  const parsed = parseSnippet(source);

  expect(parsed.text).toBe(text);
  expect(
    parsed.stops
      .map(({ index, start, end }) => `${String(index)}:${text.slice(start, end)}`)
      .join(" "),
  ).toBe(stops);
});

describe("shiftRange", () => {
  test("shifts ranges after a change, grows the one it lands in, and drops one it cuts", () => {
    const range = { start: 10, end: 14 };

    expect(shiftRange(range, { start: 2, end: 4, text: "abc" }, false)).toEqual({
      start: 11,
      end: 15,
    });
    expect(shiftRange(range, { start: 20, end: 20, text: "x" }, false)).toEqual(range);
    expect(shiftRange(range, { start: 12, end: 13, text: "xyz" }, false)).toEqual({
      start: 10,
      end: 16,
    });
    expect(shiftRange(range, { start: 14, end: 14, text: "s" }, true)).toEqual({
      start: 10,
      end: 15,
    });
    expect(shiftRange(range, { start: 14, end: 14, text: "s" }, false)).toEqual(range);
    expect(shiftRange(range, { start: 8, end: 12, text: "" }, true)).toBeUndefined();
  });
});

describe("SnippetSession", () => {
  test("walks the stops in order, keeps them in step with typing, and finishes at $0", () => {
    const { text, stops } = parseSnippet("f(${1:a}, ${2:b})$0");
    const session = new SnippetSession(stops, text.length);

    expect(text).toBe("f(a, b)");
    expect(session.navigable).toBe(true);
    expect(session.current()).toEqual({ kind: "select", ranges: [{ start: 2, end: 3 }] });

    expect(session.edited([{ start: 2, end: 3, text: "first" }], false)).toBe(true);
    expect(session.move(1)).toEqual({ kind: "select", ranges: [{ start: 9, end: 10 }] });
    expect(session.move(-1)).toEqual({ kind: "select", ranges: [{ start: 2, end: 7 }] });
    expect(session.move(-1)).toEqual({ kind: "select", ranges: [{ start: 2, end: 7 }] });
    expect(session.move(1)).toEqual({ kind: "select", ranges: [{ start: 9, end: 10 }] });
    expect(session.move(1)).toEqual({ kind: "finish", caret: 11 });
  });

  test("selects every copy of a mirrored stop and grows each as it is typed into", () => {
    const { text, stops } = parseSnippet("${1:x} = ${1:x} + 1");
    const session = new SnippetSession(stops, text.length);

    expect(session.current()).toEqual({
      kind: "select",
      ranges: [
        { start: 0, end: 1 },
        { start: 4, end: 5 },
      ],
    });
    session.edited(
      [
        { start: 0, end: 1, text: "count" },
        { start: 4, end: 5, text: "count" },
      ],
      false,
    );
    expect(session.current()).toEqual({
      kind: "select",
      ranges: [
        { start: 0, end: 5 },
        { start: 8, end: 13 },
      ],
    });
    expect(session.placeholders()).toEqual([
      { start: 0, end: 5 },
      { start: 8, end: 13 },
    ]);
  });

  test("ends when the user edits outside the active stop, but follows programmatic edits", () => {
    const { text, stops } = parseSnippet("call(${1:x}, ${2:y})");
    const session = new SnippetSession(stops, text.length);

    expect(session.edited([{ start: 0, end: 0, text: "import z;\n" }], true)).toBe(true);
    expect(session.current()).toEqual({ kind: "select", ranges: [{ start: 15, end: 16 }] });
    expect(session.extent()).toEqual({ start: 15, end: 20 });
    expect(session.edited([{ start: 19, end: 19, text: "!" }], false)).toBe(false);
  });
});
