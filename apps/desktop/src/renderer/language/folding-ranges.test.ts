import { describe, expect, test } from "vitest";
import { foldRanges } from "./folding-ranges.ts";

const TYPESCRIPT = [
  'import { readFile } from "node:fs/promises";',
  'import { join } from "node:path";',
  "",
  "interface Entry {",
  "  readonly path: string;",
  "}",
  "",
  "/**",
  " * Sums the sizes.",
  " */",
  "export function sizes(names: readonly string[]) {",
  "  for (const name of names) {",
  "    call(name);",
  "  }",
  "  return foo(",
  "    names,",
  "  );",
  "}",
];

const GO = [
  "package report",
  "",
  "import (",
  '\t"os"',
  '\t"strings"',
  ")",
  "",
  "type Entry struct {",
  "\tPath string",
  "}",
];

const at =
  (lines: readonly string[]) =>
  (line: number): string | undefined =>
    lines[line];

function range(startLine: number, endLine: number, endCharacter?: number) {
  return endCharacter === undefined ? { startLine, endLine } : { startLine, endLine, endCharacter };
}

describe("foldRanges", () => {
  test("a range tsgo ends on its closing line keeps that line in view", () => {
    expect(
      foldRanges(
        [
          range(0, 1, 33),
          range(3, 5, 1),
          range(7, 9, 3),
          range(10, 17, 1),
          range(11, 13, 3),
          range(14, 16, 3),
        ],
        at(TYPESCRIPT),
      ),
    ).toEqual([
      { start: 0, end: 1 },
      { start: 3, end: 4 },
      { start: 7, end: 8 },
      { start: 10, end: 16 },
      { start: 11, end: 12 },
      { start: 14, end: 15 },
    ]);
  });

  test("a range gopls ends before its closing line is kept as it is", () => {
    expect(foldRanges([range(2, 4, 10), range(7, 8, 12)], at(GO))).toEqual([
      { start: 2, end: 4 },
      { start: 7, end: 8 },
    ]);
  });

  test("a closing bracket indented deeper than the first line belongs to the range", () => {
    expect(foldRanges([range(0, 2)], at(["items: [", "  a,", "  ]"]))).toEqual([
      { start: 0, end: 2 },
    ]);
  });

  test("the longest range that starts on a line wins, and one-line ranges fold nothing", () => {
    expect(foldRanges([range(10, 17, 1), range(10, 12), range(12, 12, 5)], at(TYPESCRIPT))).toEqual(
      [{ start: 10, end: 16 }],
    );
  });

  test("an answer that isn't a list of ranges folds nothing", () => {
    expect(foldRanges(null, at(GO))).toEqual([]);
    expect(foldRanges([{ startLine: "1" }, 3, range(2, 4)], at(GO))).toEqual([
      { start: 2, end: 4 },
    ]);
  });
});
