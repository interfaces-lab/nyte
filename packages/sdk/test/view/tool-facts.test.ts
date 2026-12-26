import { expect, test } from "vitest";
import { pathLeaf, fileUrl } from "../../src/view/tool-facts.ts";

test.each<[string, string | undefined, string | undefined]>([
  ["/repo/src/a b.ts", undefined, "file:///repo/src/a%20b.ts"],
  ["src/a.ts", "/repo", "file:///repo/src/a.ts"],
  ["src/a.ts", undefined, undefined],
])("%s in %s opens %s", (path, cwd, url) => {
  expect(fileUrl(path, cwd)).toBe(url);
});

test(String.raw`C:\repo\b.ts is named b.ts`, () => {
  expect(pathLeaf(String.raw`C:\repo\b.ts`)).toBe("b.ts");
});
