import { describe, expect, test } from "vitest";
import { decodeSemanticTokens, semanticColor, shiftSemanticLines } from "./semantic-tokens.ts";
import type { SemanticToken } from "./semantic-tokens.ts";

const LEGEND = {
  types: ["namespace", "type", "parameter", "keyword", "function", "variable"],
  modifiers: ["declaration", "readonly", "defaultLibrary"],
};

function names(lines: ReadonlyMap<number, readonly SemanticToken[]>): Record<number, string[]> {
  return Object.fromEntries(
    [...lines].map(([line, tokens]) => [
      line,
      tokens.map((token) => `${String(token.character)}+${String(token.length)}:${token.type}`),
    ]),
  );
}

describe("decodeSemanticTokens", () => {
  test("walks the relative encoding, names modifiers and drops what the editor already colors", () => {
    const lines = decodeSemanticTokens({
      ...LEGEND,
      data: [0, 0, 4, 3, 0, 0, 5, 1, 2, 0b001, 2, 1, 7, 0, 0, 0, 8, 5, 4, 0b110],
    });

    expect(names(lines)).toStrictEqual({
      0: ["5+1:parameter"],
      2: ["1+7:namespace", "9+5:function"],
    });
    expect(lines.get(0)?.[0]?.modifiers).toStrictEqual(["declaration"]);
    expect(lines.get(2)?.[1]?.modifiers).toStrictEqual(["readonly", "defaultLibrary"]);
  });
});

describe("shiftSemanticLines", () => {
  const token: SemanticToken = { character: 0, length: 1, type: "variable", modifiers: [] };
  const lines = (): Map<number, readonly SemanticToken[]> =>
    new Map([0, 2, 3, 6].map((line) => [line, [token]]));

  test("drops the lines an edit touched and moves the lines after it by the lines it added", () => {
    const typed = lines();
    const broken = lines();

    shiftSemanticLines(typed, [
      { range: { start: { line: 2, character: 4 }, end: { line: 2, character: 4 } }, text: "x" },
    ]);
    shiftSemanticLines(broken, [
      {
        range: { start: { line: 2, character: 4 }, end: { line: 2, character: 4 } },
        text: "x\ny\n",
      },
    ]);

    expect([...typed.keys()]).toStrictEqual([0, 3, 6]);
    expect([...broken.keys()]).toStrictEqual([0, 5, 8]);
  });

  test("applies several edits, each measured against the text before all of them", () => {
    const shifted = lines();

    shiftSemanticLines(shifted, [
      {
        range: { start: { line: 4, character: 0 }, end: { line: 5, character: 0 } },
        text: "",
      },
      {
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
        text: "\n",
      },
    ]);

    expect([...shifted.keys()]).toStrictEqual([0, 3, 4, 6]);
  });
});

describe("semanticColor", () => {
  test("prefers the theme's semantic colors, most specific selector first", () => {
    const theme = {
      variable: "#D47628",
      "variable.defaultLibrary": "#D5901C",
      "*.readonly": { foreground: "#D5A910" },
      namespace: "not a color",
    };

    expect(semanticColor(theme, { type: "variable", modifiers: [] })).toBe("#d47628");
    expect(semanticColor(theme, { type: "variable", modifiers: ["defaultLibrary"] })).toBe(
      "#d5901c",
    );
    expect(semanticColor(theme, { type: "variable", modifiers: ["readonly"] })).toBe("#d5a910");
    expect(semanticColor(theme, { type: "namespace", modifiers: [] })).toBeUndefined();
  });
});
