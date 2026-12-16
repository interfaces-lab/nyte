import { expect, test } from "vitest";
import { nextTerminalTitle } from "./terminals.tsx";

test("a terminal takes the lowest number no open terminal has", () => {
  expect(nextTerminalTitle([])).toBe("Terminal 1");
  expect(nextTerminalTitle(["Terminal 1", "Terminal 2"])).toBe("Terminal 3");
  expect(nextTerminalTitle(["Terminal 2", "vim"])).toBe("Terminal 1");
});
