import { BrowserWindow } from "electron";
import { afterEach, expect, test } from "vitest";
import { resetElectron } from "../../test/fake-electron.ts";
import { startCodeWindows } from "./code-windows.ts";

afterEach(() => {
  resetElectron();
});

function codeWindows() {
  const made: BrowserWindow[] = [];
  const ports = {
    create: () => {
      const window = new BrowserWindow({ show: false });

      made.push(window);

      return window;
    },
    openNyte: () => undefined,
    home: "",
  };

  return { windows: startCodeWindows(ports), made };
}

test("a Code window asked for again before its page has shown it stays hidden, and one already up comes forward", () => {
  const { windows, made } = codeWindows();

  windows.open("/work/repo");
  const [window] = made;

  if (window === undefined) throw new Error("no window");
  windows.open("/work/repo");
  expect(made).toHaveLength(1);
  expect(window.isVisible()).toBe(false);

  window.show();
  window.minimize();
  windows.open("/work/repo");
  expect(window.isVisible()).toBe(true);
  expect(window.isMinimized()).toBe(false);
  window.close();
});
