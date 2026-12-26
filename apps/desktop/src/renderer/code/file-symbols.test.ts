import { expect, test } from "vitest";
import { fileSymbols } from "./file-symbols.ts";

test("a Markdown file's outline is its headings, each as far as the next of its level", () => {
  const text = "# Notes\n\n## First\n\nOne\n\n## Second\n\n```sh\n# not a heading\n```\n";

  expect(
    fileSymbols("notes.md", text).map(({ name, kind, line, endLine, depth }) => [
      name,
      kind,
      line,
      endLine,
      depth,
    ]),
  ).toEqual([
    ["Notes", "heading", 1, 12, 0],
    ["First", "heading", 3, 6, 1],
    ["Second", "heading", 7, 12, 1],
  ]);
  expect(fileSymbols("notes.txt", text)).toEqual([]);
});
