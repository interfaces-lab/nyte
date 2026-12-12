import { describe, expect, test } from "vitest";
import { previewMatch } from "./search-panel.tsx";

describe("previewMatch", () => {
  test("drops the indent and splits the line around the match", () => {
    expect(
      previewMatch({
        line: 403,
        column: 19,
        length: 11,
        text: "\t\tclear(d.changes[documentLog:])",
      }),
    ).toEqual({ before: "clear(d.changes[", match: "documentLog", after: ":])" });
  });

  test("starts a match far into the line at a whole word", () => {
    expect(
      previewMatch({
        line: 1,
        column: 49,
        length: 3,
        text: "the quick brown fox jumps over the lazy dog and hit tail  ",
      }),
    ).toEqual({
      before: "…brown fox jumps over the lazy dog and ",
      match: "hit",
      after: " tail",
    });
  });
});
