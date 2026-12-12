import { expect, test } from "vitest";
import { pathLeaf, fileUrl } from "../../src/view/tool-facts.ts";

test.each<[string, string | undefined, string | undefined]>([
  ["/repo/src/a b.ts", undefined, "file:///repo/src/a%20b.ts"],
  ["src/a.ts", "/repo", "file:///repo/src/a.ts"],
  ["src/a.ts", undefined, undefined],
])("%s in %s opens %s", (path, cwd, url) => {
  expect(fileUrl(path, cwd)).toBe(url);
});

test.each([
  ["src/a.ts", "a.ts"],
  [String.raw`C:\repo\b.ts`, "b.ts"],
  ["c.ts", "c.ts"],
])("%s is named %s", (path, name) => {
  expect(pathLeaf(path)).toBe(name);
});
