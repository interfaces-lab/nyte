import { expect, test } from "vitest";
import { terminalText } from "../../src/view/terminal-text.ts";

test("terminal output reads as its screen shows it", () => {
  expect(
    terminalText(
      "\u001B]0;title\u0007\u001B[1;32mok\u001B[0m 12 tests\r\nprogress 10%\rprogress 100%\n\u001B[?25hdone\u0008",
    ),
  ).toBe("ok 12 tests\nprogress 100%\ndone");
  expect(terminalText("plain")).toBe("plain");
  const report = `{"tests":[${'{"name":"ok"},'.repeat(1100)}{"name":"last"}]}`;
  expect(terminalText(`${report}\r\nDONE`)).toBe(`${report}\nDONE`);
});
