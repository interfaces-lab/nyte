import { expect, test } from "vitest";
import {
  collapsesPaste,
  PASTE_COLLAPSE_CHARS,
  PASTE_COLLAPSE_LINES,
  pastedText,
  pasteSize,
} from "../../src/view/composer-paste.ts";

const lines = (count: number): string =>
  Array.from({ length: count }, (_, at) => `line ${String(at + 1)}`).join("\n");

test("a paste keeps its text with LF endings and without the newlines it ends with", () => {
  expect(pastedText("one\r\ntwo\rthree\n\n")).toBe("one\ntwo\nthree");
  expect(pastedText("  indented\n")).toBe("  indented");
});

test("a paste collapses past the line or the character limit, not at it", () => {
  expect(collapsesPaste(lines(PASTE_COLLAPSE_LINES))).toBe(false);
  expect(collapsesPaste(lines(PASTE_COLLAPSE_LINES + 1))).toBe(true);
  expect(collapsesPaste("x".repeat(PASTE_COLLAPSE_CHARS))).toBe(false);
  expect(collapsesPaste("x".repeat(PASTE_COLLAPSE_CHARS + 1))).toBe(true);
});

test("a collapsed paste is sized by its lines, or by its characters on one line", () => {
  expect(pasteSize(lines(42))).toBe("42 lines");
  expect(pasteSize("x".repeat(5000))).toBe("5,000 characters");
});
