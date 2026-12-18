import { BrowserWindow } from "electron";
import { afterEach, expect, test } from "vitest";
import { expectCollected } from "../../test/collectable.ts";
import { app, ipcMain, resetElectron, screen } from "../../test/fake-electron.ts";
import { listenerCounts } from "../../test/listener-counts.ts";
import { startCodeWindows } from "./code-windows.ts";
import type { CodeWindows } from "./code-windows.ts";

afterEach(() => {
  resetElectron();
});

function shared(): Record<string, Record<string, number>> {
  return {
    ipcMain: listenerCounts(ipcMain),
    app: listenerCounts(app),
    screen: listenerCounts(screen),
  };
}

function openAndClose(
  windows: CodeWindows,
  made: BrowserWindow[],
  folders: readonly string[],
): Record<string, WeakRef<object>> {
  const from = made.length;

  for (const folder of folders) windows.open(folder);
  const opened = made.splice(from);

  expect(opened.every((window) => windows.has(window))).toBe(true);
  for (const window of opened) window.close();
  expect(opened.some((window) => windows.has(window))).toBe(false);

  return Object.fromEntries(
    opened.map((window, index) => [`window on ${folders[index] ?? "?"}`, new WeakRef(window)]),
  );
}

test("Nyte Code windows that close leave no entry or listener behind", async () => {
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
  const windows = startCodeWindows(ports);

  openAndClose(windows, made, ["/work/warm"]);
  const settled = shared();
  const refs = openAndClose(windows, made, ["/work/a", "/work/b", "/work/c"]);

  expect(shared()).toEqual(settled);
  await expectCollected(refs);
});
