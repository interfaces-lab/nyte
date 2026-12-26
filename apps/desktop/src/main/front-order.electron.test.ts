import { BrowserWindow } from "electron";
import { afterEach, expect, test } from "vitest";
import { resetElectron } from "../../test/fake-electron.ts";
import { frontOrder } from "./front-order.ts";

afterEach(() => {
  resetElectron();
});

test("the window that took focus last is in front, though Electron lists the newest first", () => {
  const order = frontOrder();
  const first = new BrowserWindow();
  const second = new BrowserWindow();
  const code = new BrowserWindow();

  for (const window of [first, second, code]) order.follow(window);
  expect(order.front(BrowserWindow.getAllWindows())).toBe(code);

  second.focus();
  first.focus();
  code.focus();
  expect(order.front(BrowserWindow.getAllWindows().filter((window) => window !== code))).toBe(
    first,
  );

  second.focus();
  expect(order.front([first, second])).toBe(second);
});

test("a window made later is in front of one that never took focus, and a closed one never is", () => {
  const order = frontOrder();
  const unfollowed = new BrowserWindow();
  const made = new BrowserWindow();

  order.follow(made);
  expect(order.front([unfollowed, made])).toBe(made);

  made.close();
  expect(order.front([made, unfollowed])).toBe(unfollowed);
  expect(order.front([])).toBeUndefined();
});
