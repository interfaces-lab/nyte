import { expect, test } from "vitest";
import {
  diffLineCount,
  diffLines,
  LINE_DIFF_EDITS,
  lineDiffHunks,
  readHunks,
} from "../../src/view/diff-hunks.ts";

const PATCH = [
  "diff --git a/a.ts b/a.ts",
  "index 1..2 100644",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -1,3 +1,3 @@ function main",
  " one",
  "-two",
  "+TWO",
  " three",
  String.raw`\ No newline at end of file`,
  "@@ -10 +10,2 @@",
  " ten",
  "+eleven",
  "",
].join("\n");

test("reads each hunk of a patch with its header and lines", () => {
  const hunks = readHunks(PATCH);

  expect(hunks).toEqual([
    {
      oldStart: 1,
      oldLines: 3,
      newStart: 1,
      newLines: 3,
      header: "function main",
      lines: [
        { kind: "context", text: "one" },
        { kind: "remove", text: "two" },
        { kind: "add", text: "TWO" },
        { kind: "context", text: "three" },
      ],
    },
    {
      oldStart: 10,
      oldLines: 1,
      newStart: 10,
      newLines: 2,
      header: undefined,
      lines: [
        { kind: "context", text: "ten" },
        { kind: "add", text: "eleven" },
      ],
    },
  ]);
  expect(diffLineCount(hunks)).toBe(8);
});

test("numbers removed lines on the old side and the rest on the new side", () => {
  expect(diffLines(readHunks(PATCH), 6)).toEqual([
    { kind: "hunk", text: "@@ -1,3 +1,3 @@ function main" },
    { kind: "context", number: 1, text: "one" },
    { kind: "removed", number: 2, text: "two" },
    { kind: "added", number: 2, text: "TWO" },
    { kind: "context", number: 3, text: "three" },
    { kind: "hunk", text: "@@ -10,1 +10,2 @@" },
  ]);
});

test("diffs two texts into hunks with three lines of context", () => {
  const before = Array.from({ length: 20 }, (_, index) => `line ${String(index + 1)}`);
  const after = before.map((line, index) => (index === 1 || index === 16 ? `${line}!` : line));

  const hunks = lineDiffHunks(`${before.join("\n")}\n`, `${after.join("\n")}\n`);

  expect(
    hunks?.map((hunk) => [hunk.oldStart, hunk.oldLines, hunk.newStart, hunk.newLines]),
  ).toEqual([
    [1, 5, 1, 5],
    [14, 7, 14, 7],
  ]);
  expect(hunks?.[0]?.lines).toEqual([
    { kind: "context", text: "line 1" },
    { kind: "remove", text: "line 2" },
    { kind: "add", text: "line 2!" },
    { kind: "context", text: "line 3" },
    { kind: "context", text: "line 4" },
    { kind: "context", text: "line 5" },
  ]);
});

test("a new file is one hunk from line zero, a deleted one empties to zero", () => {
  expect(lineDiffHunks("", "a\nb\n")).toEqual([
    {
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: 2,
      header: undefined,
      lines: [
        { kind: "add", text: "a" },
        { kind: "add", text: "b" },
      ],
    },
  ]);
  expect(lineDiffHunks("a\n", "")?.[0]).toMatchObject({
    oldStart: 1,
    oldLines: 1,
    newStart: 0,
    newLines: 0,
  });
  expect(lineDiffHunks("same\n", "same\n")).toEqual([]);
});

test("a diff past the edit limit is left undrawn", () => {
  const before = Array.from({ length: LINE_DIFF_EDITS }, (_, index) => `a${String(index)}`);
  const after = before.map((line) => `${line}b`);

  expect(lineDiffHunks(before.join("\n"), after.join("\n"))).toBeUndefined();
});

test("a diff read back from its own hunks gives the new text", () => {
  const before = "a\nb\nc\nd\ne\nf\ng\nh\n";
  const after = "a\nB\nc\nd\nx\ne\nf\nh\ni\n";
  const hunks = lineDiffHunks(before, after) ?? [];
  const old = before.split("\n").slice(0, -1);
  const rebuilt: string[] = [];
  let at = 0;

  for (const hunk of hunks) {
    const from = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1;
    rebuilt.push(...old.slice(at, from));
    at = from;

    for (const line of hunk.lines) {
      if (line.kind !== "add") at += 1;
      if (line.kind !== "remove") rebuilt.push(line.text);
    }
  }

  rebuilt.push(...old.slice(at));
  expect(`${rebuilt.join("\n")}\n`).toBe(after);
});
