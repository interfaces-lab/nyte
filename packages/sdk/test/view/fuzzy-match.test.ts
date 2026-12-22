import { expect, test } from "vitest";
import { mergePaths } from "../../src/view/composer-suggestions.ts";
import { fuzzyScore, searchPaths } from "../../src/view/fuzzy-match.ts";

test("scores a match at a word's start over one inside a word", () => {
  const start = fuzzyScore("fileEditor.tsx", "ed") ?? 0;
  const inside = fuzzyScore("scheduled.tsx", "ed") ?? 0;

  expect(start).toBeGreaterThan(inside);
  expect(fuzzyScore("editor.ts", "editor.ts")).toBe(1000);
  expect(fuzzyScore("editor.ts", "zed")).toBeUndefined();
});

test("a file search puts names before folders, best first, and keeps the listing's order", () => {
  const paths = [
    "editor/menu.ts",
    "src/edit.ts",
    "src/file-editor.ts",
    "src/other.ts",
    "x/edit.ts",
  ];

  expect(searchPaths(paths, "edit", 10)).toEqual([
    "src/edit.ts",
    "x/edit.ts",
    "src/file-editor.ts",
    "editor/menu.ts",
  ]);
  expect(searchPaths(paths, "EDIT", 1)).toEqual(["src/edit.ts"]);
  expect(searchPaths(paths, "", 2)).toEqual(["editor/menu.ts", "src/edit.ts"]);
});

test("merges a listing's change in the server's order", () => {
  expect(mergePaths(["a.ts", "c.ts", "d.ts"], ["b.ts", "c.ts", "e.ts"], new Set(["d.ts"]))).toEqual(
    ["a.ts", "b.ts", "c.ts", "e.ts"],
  );
});
