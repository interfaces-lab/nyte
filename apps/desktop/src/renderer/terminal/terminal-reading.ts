import { CellFlag } from "./vt/screen.ts";
import type { Screen } from "./vt/index.ts";

function rowText(screen: Screen, row: number): string {
  let text = "";

  for (let column = 0; column < screen.cols; column += 1) {
    const index = row * screen.cols + column;

    const seen = ((screen.flags[index] ?? 0) & CellFlag.INVISIBLE) === 0;

    if (screen.width[index] !== 0) text += (seen && screen.text(index)) || " ";
  }

  return text.trimEnd();
}

function scrolledRows(before: readonly string[], after: readonly string[]): number {
  let best = { by: 0, kept: 0 };

  for (let by = 0; by < before.length; by += 1) {
    let kept = 0;

    for (let row = 0; row + by < before.length; row += 1) {
      if (after[row] !== "" && after[row] === before[row + by]) kept += 1;
    }

    if (kept > best.kept) best = { by, kept };
  }

  return best.by;
}

export interface TerminalReading {
  readonly element: HTMLElement;
  update(this: void, screen: Screen, cursorRow: number | undefined): void;
}

export function terminalReading(className: string): TerminalReading {
  const element = document.createElement("div");
  let shown: readonly string[] = [];

  element.className = className;
  element.setAttribute("role", "log");
  element.setAttribute("aria-label", "Terminal output");

  return {
    element,
    update(screen, cursorRow) {
      const next = Array.from({ length: screen.rows }, (_, row) => rowText(screen, row));
      const by = scrolledRows(shown, next);
      const opening = shown.length === 0;

      for (let row = 0; row < by; row += 1) element.firstElementChild?.remove();
      while (element.childElementCount > next.length) element.lastElementChild?.remove();

      for (const [row, text] of next.entries()) {
        const line = element.children[row] ?? element.appendChild(document.createElement("div"));

        line.setAttribute("aria-live", opening || row === cursorRow ? "off" : "polite");
        if (line.textContent !== text) line.textContent = text;
      }
      shown = next;
    },
  };
}
