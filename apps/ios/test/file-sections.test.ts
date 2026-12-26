import { describe, expect, it } from "vitest";
import type { Hunk } from "@nyte-ai/sdk/view";
import type { FileChange, FileGroup } from "../src/changes/diff-lines.ts";
import { fileSections } from "../src/changes/file-sections.ts";
import type { FileView } from "../src/changes/file-sections.ts";

function hunk(lines: number): Hunk {
  return {
    oldStart: 1,
    oldLines: 0,
    newStart: 1,
    newLines: lines,
    header: undefined,
    lines: Array.from({ length: lines }, (_, index) => ({
      kind: "add",
      text: `line ${String(index)}`,
    })),
  };
}

function file(path: string, lines = 2): FileChange {
  return {
    key: path,
    path,
    status: "modified",
    added: lines,
    removed: 0,
    detail: undefined,
    hunks: [hunk(lines)],
    lineCount: lines + 1,
    revert: undefined,
  };
}

function sections(
  groups: readonly FileGroup[],
  views: ReadonlyMap<string, FileView> = new Map(),
  initialPath?: string,
) {
  return fileSections({ groups, views, initialPath });
}

describe("changed file sections", () => {
  it("gives each file its own card when the group has no name", () => {
    const made = sections([{ title: undefined, files: [file("a.ts"), file("b.ts")] }]);

    expect(made.map((section) => [section.opensCard, section.closesCard])).toEqual([
      [true, true],
      [true, true],
    ]);
    expect(made.every((section) => section.heading === undefined)).toBe(true);
  });

  it("puts a named group in one card under its name and count", () => {
    const made = sections([
      { title: "Staged", files: [file("a.ts")] },
      { title: "Unstaged", files: [file("b.ts"), file("c.ts"), file("d.ts")] },
    ]);

    expect(made.map((section) => section.heading)).toEqual([
      { title: "Staged", count: 1 },
      { title: "Unstaged", count: 3 },
      undefined,
      undefined,
    ]);
    expect(made.map((section) => [section.opensCard, section.closesCard])).toEqual([
      [true, true],
      [true, false],
      [false, false],
      [false, true],
    ]);
  });

  it("opens up to three files and closes the rest", () => {
    const three = sections([
      { title: undefined, files: [file("a.ts"), file("b.ts"), file("c.ts")] },
    ]);
    const four = sections(
      [{ title: undefined, files: [file("a.ts"), file("b.ts"), file("c.ts"), file("d.ts")] }],
      new Map(),
      "c.ts",
    );

    expect(three.map((section) => section.view)).toEqual(["head", "head", "head"]);
    expect(four.map((section) => section.view)).toEqual(["closed", "closed", "head", "closed"]);
    expect(four.map((section) => section.data.length)).toEqual([0, 0, 3, 0]);
  });

  it("holds the lines past the limit until the whole file is asked for", () => {
    const long = file("schema.sql", 423);
    const [head] = sections([{ title: undefined, files: [long] }]);
    const [whole] = sections([{ title: undefined, files: [long] }], new Map([[long.key, "whole"]]));

    expect(head?.data.length).toBe(400);
    expect(head?.hidden).toBe(24);
    expect(whole?.data.length).toBe(424);
    expect(whole?.hidden).toBe(0);
  });
});
