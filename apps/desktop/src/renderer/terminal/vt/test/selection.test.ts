import { describe, expect, test } from "vitest";

import { openTerminal } from "./harness.ts";

import type { SelectionInput } from "../index.ts";

const cell = { width: 8, height: 16 };

function at(
  action: SelectionInput["action"],
  col: number,
  row: number,
  time: number,
): SelectionInput {
  const inset = action === "drag" ? cell.width - 2 : 2;

  return {
    action,
    col,
    row,
    x: col * cell.width + inset,
    y: row * cell.height + 2,
    time,
    rectangle: false,
  };
}

describe("selection", () => {
  test("press and drag select text", async () => {
    const session = await openTerminal({ cols: 40, rows: 5 });
    const terminal = session.terminal;

    session.write("hello world\r\nsecond line");
    terminal.select(at("press", 0, 0, 1000));
    expect(terminal.hasSelection()).toBe(false);
    terminal.select(at("drag", 4, 0, 1010));
    terminal.select(at("release", 4, 0, 1020));
    expect(terminal.hasSelection()).toBe(true);
    expect(terminal.selectionText()).toBe("hello");
    terminal.frame(true);
    expect([terminal.screen.selectionStart[0], terminal.screen.selectionEnd[0]]).toEqual([0, 4]);
    terminal.clearSelection();
    expect(terminal.hasSelection()).toBe(false);
  });

  test("double click selects a word and triple click a line", async () => {
    const session = await openTerminal({ cols: 40, rows: 5 });
    const terminal = session.terminal;

    session.write("hello world\r\nsecond line");
    terminal.select(at("press", 8, 0, 1000));
    terminal.select(at("release", 8, 0, 1050));
    terminal.select(at("press", 8, 0, 1200));
    expect(terminal.selectionText()).toBe("world");
    terminal.select(at("release", 8, 0, 1250));
    terminal.select(at("press", 8, 0, 1400));
    expect(terminal.selectionText()).toBe("hello world");
  });
});
