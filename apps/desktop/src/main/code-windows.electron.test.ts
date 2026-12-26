import { BrowserWindow } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { CODE_CHANNELS } from "../shared/code-contract.ts";
import { startCodeWindows } from "./code-windows.ts";
import type { CodeWindowStart } from "./code-windows.ts";

afterEach(() => {
  resetElectron();
});

function codeWindows() {
  const made: BrowserWindow[] = [];
  const starts: CodeWindowStart[] = [];
  const ports = {
    create: (start: CodeWindowStart) => {
      const window = new BrowserWindow({ show: false });

      made.push(window);
      starts.push(start);

      return window;
    },
    openNyte: () => undefined,
    home: "",
  };

  return { windows: startCodeWindows(ports), made, starts };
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
  const focused = vi.spyOn(window, "focus");
  windows.open("/work/repo");
  expect(focused).toHaveBeenCalledOnce();
  window.close();
});

test("a file asked for after a Code window's renderer crashed waits for the page that loads again", () => {
  const { windows, made } = codeWindows();

  windows.open("/work/repo");
  const [window] = made;

  if (window === undefined) throw new Error("no window");
  windows.ready(window);
  windows.lost(window);
  const sent = vi.spyOn(window.webContents, "send");

  windows.open("/work/repo", undefined, { path: "/work/repo/a.ts", line: 7 });
  expect(sent).not.toHaveBeenCalled();

  windows.ready(window);
  expect(sent.mock.calls).toEqual([[CODE_CHANNELS.openFile, "a.ts", 7]]);
  window.close();
});

test("a switch to a Code window already up shows its file at the line", () => {
  const { windows, made } = codeWindows();

  windows.open("/work/repo");
  const [window] = made;

  if (window === undefined) throw new Error("no window");
  windows.ready(window);
  const sent = vi.spyOn(window.webContents, "send");

  windows.open("/work/repo", undefined, { path: "/work/repo/src/app.ts", line: 42 });
  windows.open("/work/repo", undefined, { path: "/elsewhere/notes.md", line: 3 });

  expect(sent.mock.calls).toEqual([[CODE_CHANNELS.openFile, "src/app.ts", 42]]);
  window.close();
});

test("a switch opens a new Code window over the window it came from, on the file it brings", () => {
  const { windows, made, starts } = codeWindows();
  const from = new BrowserWindow({ x: 120, y: 80, width: 1280, height: 820 });

  windows.open("/work/repo", from, { path: "/work/repo/a.ts", line: 7 });

  expect(starts).toEqual([
    {
      title: "Nyte Code — repo",
      query: {
        folder: "/work/repo",
        tab: JSON.stringify({ kind: "file", path: "a.ts", line: 7 }),
      },
      bounds: { x: 120, y: 80, width: 1280, height: 820 },
    },
  ]);
  for (const window of [...made, from]) window.close();
});

test("the same folder on another host opens a Code window of its own, and only this machine's is kept", () => {
  const starts: CodeWindowStart[] = [];
  const made: BrowserWindow[] = [];
  const keptFolders: string[] = [];
  const from = new BrowserWindow({});
  const windows = startCodeWindows({
    create: (start) => {
      const window = new BrowserWindow({ show: false });

      starts.push(start);
      made.push(window);

      return window;
    },
    openNyte: () => undefined,
    findOrigin: (window) => (window === from ? "http://air" : "http://here"),
    onFolder: (folder) => keptFolders.push(folder),
  });

  windows.open("/work/repo");
  windows.open("/work/repo", from);
  windows.open("/work/repo", from);

  expect(starts.map(({ origin }) => origin)).toEqual([undefined, "http://air"]);
  expect(keptFolders).toEqual(["/work/repo"]);
  for (const window of [...made, from]) window.close();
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
