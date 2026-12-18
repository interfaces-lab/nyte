import { BrowserWindow } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { CODE_CHANNELS } from "../shared/code-contract.ts";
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

test("a chat asked for after a Code window's renderer crashed waits for the page that loads again", () => {
  const { windows, made } = codeWindows();

  windows.open("/work/repo");
  const [window] = made;

  if (window === undefined) throw new Error("no window");
  windows.ready(window);
  windows.lost(window);
  const sent = vi.spyOn(window.webContents, "send");

  windows.open("/work/repo", undefined, "chat_1");
  expect(sent).not.toHaveBeenCalled();

  windows.ready(window);
  expect(sent.mock.calls).toEqual([[CODE_CHANNELS.showChat, "chat_1"]]);
  window.close();
});

function askClosing(sender: { readonly id: number }): unknown {
  const event: { sender: { readonly id: number }; returnValue?: unknown } = { sender };

  ipcMain.emit(CODE_CHANNELS.closing, event);

  return event.returnValue;
}

test("a Code window's page unloading on a reload keeps its terminals, and one unloading as it closes stops them", () => {
  const { windows, made } = codeWindows();

  windows.open("/work/repo");
  const [window] = made;

  if (window === undefined) throw new Error("no window");
  expect(askClosing(window.webContents)).toBe(false);

  const asked: unknown[] = [];

  window.once("close", () => asked.push(askClosing(window.webContents)));
  window.close();
  expect(asked).toEqual([true]);
  expect(askClosing({ id: -1 })).toBe(true);
});
