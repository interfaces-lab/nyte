// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { attachPointer } from "./terminal-pointer.ts";
import type { Terminal } from "./vt/index.ts";

test("a modifier key pressed after a hovered terminal is hidden doesn't reach the terminal", () => {
  const canvas = document.body.appendChild(document.createElement("canvas"));
  const looked: number[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- looking for a link reads the grid's size alone
  const terminal = {
    get cols() {
      looked.push(1);

      return 80;
    },
    rows: 24,
  } as unknown as Terminal;
  const stop = attachPointer({
    terminal,
    canvas,
    cell: () => ({ width: 10, height: 20 }),
    tracking: () => false,
    send: () => undefined,
    focus: () => undefined,
    selecting: () => undefined,
    scrolled: () => undefined,
    linkModifier: () => true,
    link: () => null,
    showLink: () => undefined,
    openLink: () => undefined,
  });
  const press = (): void => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Meta" }));
  };

  canvas.dispatchEvent(new MouseEvent("mousemove", { clientX: 15, clientY: 15 }));
  press();
  expect(looked).toHaveLength(2);

  canvas.remove();
  press();
  expect(looked).toHaveLength(2);
  stop();
});
