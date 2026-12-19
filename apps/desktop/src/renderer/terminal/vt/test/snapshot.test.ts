import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import { openTerminal, restoreSession } from "./harness.ts";

import type { Terminal } from "../index.ts";

const fixtures: unknown = JSON.parse(
  await readFile(
    new URL("../../../../../../../server/modules/terminals/testdata/parity.json", import.meta.url),
    "utf8",
  ),
);

const cases = readCases(fixtures);

describe("server snapshots", () => {
  test.each(cases)(
    "$name restores the screen the same bytes draw",
    async ({ cols, rows, input, tail, snapshot }) => {
      const direct = await openTerminal({ cols, rows });
      const restored = await restoreSession(snapshot);

      direct.terminal.write(input);
      direct.terminal.write(tail);
      restored.terminal.write(tail);

      expect(screenState(restored.terminal)).toEqual(screenState(direct.terminal));
    },
  );
});

function screenState(terminal: Terminal) {
  const frame = terminal.frame(true);
  const screen = terminal.screen;
  const cells = Array.from({ length: screen.cols * screen.rows }, (_, index) => index);

  return {
    size: [terminal.cols, terminal.rows],
    text: Array.from({ length: screen.rows }, (_, y) =>
      cells
        .slice(y * screen.cols, (y + 1) * screen.cols)
        .filter((index) => screen.width[index] !== 0)
        .map((index) => screen.text(index) || " ")
        .join("")
        .trimEnd(),
    ),
    cursor: frame.cursor === null ? null : { x: frame.cursor.x, y: frame.cursor.y },
    fg: [...screen.fg],
    bg: [...screen.bg],
    flags: [...screen.flags],
    underline: [...screen.underline],
    wrapped: [...screen.wrapped],
    hyperlinks: cells.map((index) =>
      terminal.hyperlink(index % screen.cols, Math.floor(index / screen.cols)),
    ),
    scrollbar: terminal.scrollbar(),
    mouseTracking: terminal.mouseTracking(),
    alternateScroll: terminal.alternateScroll(),
  };
}

function readCases(value: unknown) {
  if (!Array.isArray(value)) throw new Error("parity.json is not a list");

  return value.map((entry: unknown) => {
    if (
      !(entry instanceof Object) ||
      !("name" in entry && typeof entry.name === "string") ||
      !("cols" in entry && typeof entry.cols === "number") ||
      !("rows" in entry && typeof entry.rows === "number") ||
      !("input" in entry && typeof entry.input === "string") ||
      !("snapshot" in entry && typeof entry.snapshot === "string") ||
      !("tail" in entry)
    ) {
      throw new Error("parity.json has a malformed case");
    }

    return {
      name: entry.name,
      cols: entry.cols,
      rows: entry.rows,
      input: Buffer.from(entry.input, "base64"),
      tail: typeof entry.tail === "string" ? Buffer.from(entry.tail, "base64") : new Uint8Array(),
      snapshot: Buffer.from(entry.snapshot, "base64"),
    };
  });
}
