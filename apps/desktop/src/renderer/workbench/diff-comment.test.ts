import { parsePatchFiles } from "@nyte-ai/ui/diffs";
import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import { describe, expect, it } from "vitest";
import { commentAt, commentOnFirstChange, placeComment } from "./diff-comment.ts";

function parse(body: string): FileDiffMetadata {
  const patch = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n${body}`;
  const file = parsePatchFiles(patch)[0]?.files[0];
  if (file === undefined) throw new Error("the patch holds no file");
  return file;
}

const DIFF = parse(`@@ -10,4 +10,5 @@
 ten
-eleven
+ELEVEN
+eleven and a half
 twelve
 thirteen
@@ -40,3 +41,2 @@
 forty
-forty one
 forty two
`);

describe("commentOnFirstChange", () => {
  it("takes the first change's added lines", () => {
    expect(commentOnFirstChange(DIFF)).toEqual({
      lines: { side: "new", start: 11, end: 12 },
      code: "ELEVEN\neleven and a half\n",
      unfolded: false,
    });
  });

  it("takes the removed lines when the change adds none", () => {
    expect(
      commentOnFirstChange(parse("@@ -40,3 +41,2 @@\n forty\n-forty one\n forty two\n")),
    ).toEqual({ lines: { side: "old", start: 41, end: 41 }, code: "forty one\n", unfolded: false });
  });
});

describe("commentAt", () => {
  it.each([
    ["one added line", { start: 11, side: "additions", end: 11 }, "new", 11, 11, "ELEVEN\n"],
    [
      "dragged upwards",
      { start: 13, side: "additions", end: 12 },
      "new",
      12,
      13,
      "eleven and a half\ntwelve\n",
    ],
    ["a removed line", { start: 11, side: "deletions", end: 11 }, "old", 11, 11, "eleven\n"],
    [
      "from a removed line into the added ones",
      { start: 11, side: "deletions", end: 12, endSide: "additions" },
      "new",
      11,
      12,
      "ELEVEN\neleven and a half\n",
    ],
    [
      "from an unchanged line on the old side into the new one",
      { start: 13, side: "deletions", end: 41, endSide: "additions" },
      "new",
      14,
      41,
      "thirteen\nforty\n",
    ],
    [
      "across a gap the diff doesn't show",
      { start: 14, side: "additions", end: 41 },
      "new",
      14,
      41,
      "thirteen\nforty\n",
    ],
  ] as const)("%s", (_, picked, side, start, end, code) => {
    expect(commentAt(DIFF, picked)).toEqual({
      lines: { side, start, end },
      code,
      unfolded: end > 14 && start < 41,
    });
  });

  it("answers nothing for a line the diff doesn't hold", () => {
    expect(commentAt(DIFF, { start: 25, side: "additions", end: 25 })).toBeUndefined();
  });
});

describe("placeComment", () => {
  const comment = {
    lines: { side: "new", start: 11, end: 12 },
    code: "ELEVEN\neleven and a half\n",
    unfolded: false,
  } as const;

  it("follows its lines when the file above them grew", () => {
    const moved = parse(`@@ -10,4 +13,5 @@
 ten
-eleven
+ELEVEN
+eleven and a half
 twelve
 thirteen
`);
    expect(placeComment(moved, comment)).toEqual({
      lines: { side: "new", start: 14, end: 15 },
      anchor: 15,
    });
  });

  it("takes the nearest of two copies", () => {
    const twice = parse(`@@ -1,1 +1,2 @@
+same
 one
@@ -30,1 +31,2 @@
+same
 thirty
`);
    const near = {
      lines: { side: "new", start: 29, end: 29 },
      code: "same\n",
      unfolded: false,
    } as const;
    expect(placeComment(twice, near)?.anchor).toBe(31);
  });

  it("keeps its lines when it is on code only an unfolded file shows, though a hunk holds the same text", () => {
    const lines = { side: "new", start: 25, end: 25 } as const;
    expect(placeComment(DIFF, { lines, code: "ten\n", unfolded: true })).toEqual({
      lines,
      anchor: 14,
    });
  });

  it("stays by its old place, with its own lines, once the code it is on was rewritten", () => {
    const rewritten = parse(`@@ -10,3 +10,3 @@
 ten
-eleven
+something else
 twelve
`);
    expect(placeComment(rewritten, comment)).toEqual({ lines: comment.lines, anchor: 12 });
  });
});
