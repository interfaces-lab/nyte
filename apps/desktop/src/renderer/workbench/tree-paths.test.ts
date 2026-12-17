import { FileTree } from "@nyte-ai/ui/trees";
import { expect, test } from "vitest";
import { TreePaths } from "./tree-paths.ts";

function held(tree: FileTree, paths: readonly string[]): readonly string[] {
  return paths.filter((path) => tree.getItem(path) !== null);
}

test("shows the paths and the folders above them", () => {
  const tree = new FileTree({ paths: [] });
  const shown = new TreePaths();

  shown.sync(tree, ["a/b/c.ts", "a/d.ts", "e.ts"]);

  expect(held(tree, ["a/", "a/b/", "a/b/c.ts", "a/d.ts", "e.ts"])).toHaveLength(5);
  expect(shown.has("a/b/")).toBe(true);
  expect(shown.has("a/b/c.ts")).toBe(true);
  expect(shown.folders()).toEqual(["a/b/", "a/"]);
});

test("adds and removes only the paths that changed, and a folder once nothing under it is left", () => {
  const tree = new FileTree({ paths: [] });
  const shown = new TreePaths();

  shown.sync(tree, ["a/b.ts", "a/c.ts", "d.ts"]);
  shown.sync(tree, ["a/c.ts", "d.ts", "e/f.ts"]);

  expect(held(tree, ["a/", "a/b.ts", "a/c.ts", "e/", "e/f.ts"])).toEqual([
    "a/",
    "a/c.ts",
    "e/",
    "e/f.ts",
  ]);

  shown.sync(tree, ["a/g.ts", "d.ts", "e/f.ts"]);
  shown.sync(tree, ["d.ts"]);

  expect(held(tree, ["a/", "a/g.ts", "e/", "e/f.ts", "d.ts"])).toEqual(["d.ts"]);
  expect(shown.has("a/")).toBe(false);
  expect(shown.folders()).toEqual([]);
});
