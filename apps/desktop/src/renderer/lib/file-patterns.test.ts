import { expect, test } from "vitest";
import { filePatterns } from "./file-patterns.ts";

test("a plain path stands for a file or everything in a folder, and globs stay as written", () => {
  expect(filePatterns("src/lib")).toEqual(["src/lib", "src/lib/**"]);
  expect(filePatterns("./src/lib/")).toEqual(["src/lib/**"]);
  expect(filePatterns("lib")).toEqual(["lib", "**/lib/**"]);
  expect(filePatterns("./src/lib/*.ts, *.{js,jsx}; docs/**")).toEqual([
    "src/lib/*.ts",
    "*.{js,jsx}",
    "docs/**",
  ]);
  expect(filePatterns(" , ./ ,")).toEqual([]);
});
