import { describe, expect, test } from "vitest";
import {
  diffHunks,
  hunkAtLine,
  keptBase,
  pendingHunks,
  splitLines,
  stepReview,
  undoEdit,
} from "./review-hunks.ts";
import type { ReviewHunk } from "./review-hunks.ts";

function applyAll(base: string, hunks: readonly ReviewHunk[]): string {
  const lines = splitLines(base);
  const out: string[] = [];
  let at = 0;

  for (const hunk of hunks) {
    out.push(...lines.slice(at, hunk.baseStart), ...hunk.added);
    at = hunk.baseStart + hunk.removed.length;
  }

  return out.concat(lines.slice(at)).join("");
}

function applyEdit(text: string, edit: ReturnType<typeof undoEdit>): string {
  const lines = text.split(/(?<=\n)/u);
  const offset = (position: { line: number; character: number }): number =>
    lines.slice(0, position.line).join("").length + position.character;

  return text.slice(0, offset(edit.range.start)) + edit.text + text.slice(offset(edit.range.end));
}

describe("diffHunks", () => {
  test("finds changed runs, created files, and pure deletions", () => {
    expect(diffHunks("a\nb\nc\nd\ne\nf\ng\n", "a\nB\nc\nd\ne\nF\nG\nh\n")).toEqual([
      { baseStart: 1, removed: ["b\n"], start: 1, added: ["B\n"] },
      { baseStart: 5, removed: ["f\n", "g\n"], start: 5, added: ["F\n", "G\n", "h\n"] },
    ]);
    expect(diffHunks("", "x\ny\n")).toEqual([
      { baseStart: 0, removed: [], start: 0, added: ["x\n", "y\n"] },
    ]);
    expect(diffHunks("a\nb\nc\n", "a\nc\n")).toEqual([
      { baseStart: 1, removed: ["b\n"], start: 1, added: [] },
    ]);
  });

  test("preserves CRLF breaks and trailing-newline changes on the last line", () => {
    expect(diffHunks("a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n")).toEqual([
      { baseStart: 1, removed: ["b\r\n"], start: 1, added: ["B\r\n"] },
    ]);
    expect(diffHunks("a\r\nb\r\n", "a\nb\n")).toHaveLength(1);
    expect(diffHunks("a\nb", "a\nb\nc\n")).toEqual([
      { baseStart: 1, removed: ["b"], start: 1, added: ["b\n", "c\n"] },
    ]);
    expect(diffHunks("a\nb\n", "a\nc")).toEqual([
      { baseStart: 1, removed: ["b\n"], start: 1, added: ["c"] },
    ]);
  });

  test("keeping every hunk gives the file, undoing every hunk gives base", () => {
    const base = Array.from({ length: 400 }, (_, index) => `line ${String(index % 37)}\n`).join("");
    const current = splitLines(base)
      .map((line, index) => (index % 7 === 0 ? `changed ${String(index)}\n` : line))
      .filter((_, index) => index % 11 !== 3)
      .join("")
      .concat("tail");
    const hunks = diffHunks(base, current);

    expect(applyAll(base, hunks)).toBe(current);
    expect(hunks.reduceRight((text, hunk) => applyEdit(text, undoEdit(text, hunk)), current)).toBe(
      base,
    );
  });

  test("a heavy rewrite of a large file stays fast", () => {
    const base = Array.from({ length: 20_000 }, (_, index) => `line ${String(index)}\n`).join("");
    const current = splitLines(base)
      .map((line, index) => (index % 3 === 0 ? `${line.trimEnd()}!\n` : line))
      .join("");
    const started = performance.now();
    const hunks = diffHunks(base, current);

    expect(performance.now() - started).toBeLessThan(1000);
    expect(applyAll(base, hunks)).toBe(current);
  });
});

test("pendingHunks hides only unsaved owner changes that miss every agent hunk, and diffs created files against empty", () => {
  const base = "one\ntwo\nthree\nfour\nfive\nsix\n";
  const saved = "one\nTWO\nthree\nfour\nfive\nsix\n";

  expect(pendingHunks({ base, current: saved, saved })).toHaveLength(1);
  expect(
    pendingHunks({ base, current: "one\nTWO\nthree\nfour\nfive\nmine\nsix\n", saved }),
  ).toEqual([{ baseStart: 1, removed: ["two\n"], start: 1, added: ["TWO\n"] }]);
  expect(
    pendingHunks({ base, current: "one\nTWO and mine\nthree\nfour\nfive\nsix\n", saved }),
  ).toHaveLength(1);
  expect(
    pendingHunks({ base, current: "one\nTWO\nmine\nthree\nfour\nfive\nsix\n", saved }),
  ).toEqual([{ baseStart: 1, removed: ["two\n"], start: 1, added: ["TWO\n", "mine\n"] }]);
  expect(pendingHunks({ base: undefined, current: "new\n" })).toEqual([
    { baseStart: 0, removed: [], start: 0, added: ["new\n"] },
  ]);
});

describe("keep and undo", () => {
  const base = "a\nb\nc\nd\ne\n";
  const current = "a\nB\nc\nd\nE\nf\n";
  const [first, second] = diffHunks(base, current);

  test("keptBase updates only the kept hunk, or starts base for a created file", () => {
    if (first === undefined) throw new Error("no hunk");
    const next = keptBase(base, first);

    expect(next).toBe("a\nB\nc\nd\ne\n");
    expect(diffHunks(next, current)).toEqual([second]);

    const [made] = diffHunks("", "x\n");

    if (made === undefined) throw new Error("no hunk");
    expect(keptBase(undefined, made)).toBe("x\n");
  });

  test("undoEdit restores normal, EOF-no-newline, and pure-deletion hunks", () => {
    if (second === undefined) throw new Error("no hunk");
    const edit = undoEdit(current, second);

    expect(edit).toEqual({
      range: { start: { line: 4, character: 0 }, end: { line: 6, character: 0 } },
      text: "e\n",
    });
    expect(applyEdit(current, edit)).toBe("a\nB\nc\nd\ne\n");

    const [eof] = diffHunks("a\nb\n", "a\nc");

    if (eof === undefined) throw new Error("no hunk");
    expect(applyEdit("a\nc", undoEdit("a\nc", eof))).toBe("a\nb\n");

    const [del] = diffHunks("a\nb\nc\n", "a\nc\n");

    if (del === undefined) throw new Error("no hunk");
    expect(applyEdit("a\nc\n", undoEdit("a\nc\n", del))).toBe("a\nb\nc\n");
  });
});

test("hunkAtLine finds added lines, or the line after a pure deletion", () => {
  const hunks = diffHunks("a\nb\nc\nd\ne\n", "a\nB\nB2\nc\ne\n");

  expect(hunkAtLine(hunks, 1)).toBe(0);
  expect(hunkAtLine(hunks, 2)).toBe(0);
  expect(hunkAtLine(hunks, 3)).toBe(-1);
  expect(hunkAtLine(hunks, 4)).toBe(1);
});

describe("stepReview", () => {
  const hunks = diffHunks("a\nb\nc\nd\ne\nf\n", "a\nB\nc\nd\nE\nf\n");
  const files = ["a.ts", "b.ts", "c.ts"];

  test("steps within a file, across files, and wraps around", () => {
    expect(stepReview({ files, path: "b.ts", hunks, line: 0, direction: 1 })).toEqual({
      kind: "hunk",
      index: 0,
    });
    expect(stepReview({ files, path: "b.ts", hunks, line: 4, direction: -1 })).toEqual({
      kind: "hunk",
      index: 0,
    });
    expect(stepReview({ files, path: "b.ts", hunks, line: 4, direction: 1 })).toEqual({
      kind: "file",
      path: "c.ts",
      at: "first",
    });
    expect(stepReview({ files, path: "b.ts", hunks, line: 1, direction: -1 })).toEqual({
      kind: "file",
      path: "a.ts",
      at: "last",
    });
    expect(stepReview({ files, path: "c.ts", hunks, line: 5, direction: 1 })).toEqual({
      kind: "file",
      path: "a.ts",
      at: "first",
    });
    expect(stepReview({ files, path: "a.ts", hunks, line: 0, direction: -1 })).toEqual({
      kind: "file",
      path: "c.ts",
      at: "last",
    });
    expect(stepReview({ files: ["b.ts"], path: "b.ts", hunks, line: 4, direction: 1 })).toEqual({
      kind: "hunk",
      index: 0,
    });
  });

  test("handles non-reviewing, unloaded, and empty lists", () => {
    expect(stepReview({ files, path: "bb.ts", hunks: [], line: 3, direction: 1 })).toEqual({
      kind: "file",
      path: "c.ts",
      at: "first",
    });
    expect(
      stepReview({ files, path: null, hunks: undefined, line: undefined, direction: 1 }),
    ).toEqual({ kind: "file", path: "a.ts", at: "first" });
    expect(
      stepReview({ files, path: "b.ts", hunks: undefined, line: undefined, direction: 1 }),
    ).toEqual({ kind: "file", path: "b.ts", at: "first" });
    expect(stepReview({ files: [], path: "a.ts", hunks: [], line: 0, direction: 1 })).toBeNull();
  });
});
