// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { terminalReading } from "./terminal-reading.ts";
import { createGrid } from "./vt/screen.ts";

function drawScreen(lines: readonly string[]) {
  const { screen } = createGrid(12, 4);

  for (const [row, line] of lines.entries()) {
    for (const [column, letter] of Array.from(line).entries()) {
      screen.glyph[row * screen.cols + column] = letter.codePointAt(0) ?? 0;
    }
  }

  return screen;
}

test("the lines on screen read as text, and a scroll adds only the new ones", () => {
  const { element, update } = terminalReading("hidden");
  const lines = () => [...element.children].map((line) => line.textContent);

  update(drawScreen(["$ ls", "a.ts", "b.ts", "$ make"]), 3);
  expect(lines()).toEqual(["$ ls", "a.ts", "b.ts", "$ make"]);
  const kept = [...element.children].slice(1);

  update(drawScreen(["a.ts", "b.ts", "$ make", "built 3"]), undefined);
  expect(lines()).toEqual(["a.ts", "b.ts", "$ make", "built 3"]);
  expect([...element.children].slice(0, 3)).toEqual(kept);
  expect(element.lastElementChild?.getAttribute("aria-live")).toBe("polite");

  update(drawScreen(["a.ts", "b.ts", "built 3", "$ r"]), 3);
  expect(element.lastElementChild?.getAttribute("aria-live")).toBe("off");
});
