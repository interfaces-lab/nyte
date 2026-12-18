import { setTimeout as nextTask } from "node:timers/promises";
import { BrowserWindow } from "electron";
import { afterEach, expect, test } from "vitest";
import { expectCollected } from "../../test/collectable.ts";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { listenerCounts } from "../../test/listener-counts.ts";
import { CANVAS_PREVIEW_CHANNELS } from "../shared/canvas-preview.ts";
import { registerCanvasPreview } from "./canvas-preview.ts";
import { trustAppWindow } from "./trusted-sender.ts";

afterEach(() => {
  resetElectron();
});

const REQUEST = {
  module: { runtime: 1, code: "export default () => null", title: "Bench" },
  hostInfo: { name: "Nyte", version: "0.0.0" },
  hostContext: { theme: "light" },
};

async function previewsThatFail(
  sender: { readonly id: number },
  count: number,
): Promise<Record<string, WeakRef<object>>> {
  const refs: Record<string, WeakRef<object>> = {};
  const before = new Set(BrowserWindow.getAllWindows());
  const runs = Array.from({ length: count }, (_, index) =>
    ipcMain.invoke(CANVAS_PREVIEW_CHANNELS.preview, sender, {
      id: `canvas-${String(index)}`,
      ...REQUEST,
    }),
  );

  for (const window of BrowserWindow.getAllWindows()) {
    if (!before.has(window)) {
      refs[`preview window ${String(Object.keys(refs).length)}`] = new WeakRef(window);
    }
  }
  expect(Object.keys(refs)).toHaveLength(count);
  const ended = await Promise.all(
    runs.map((run) =>
      Promise.resolve(run).then(
        () => "rendered",
        (cause: unknown) => (cause instanceof Error ? cause.message.split(":")[0] : String(cause)),
      ),
    ),
  );

  expect(ended).toEqual(
    Array.from({ length: count }, () => "The preview window could not render the canvas"),
  );

  return refs;
}

test("canvas previews that end destroy their offscreen windows and keep nothing of them", async () => {
  const before = { ipcMain: listenerCounts(ipcMain), handlers: ipcMain.handlers.size };
  const unregister = registerCanvasPreview();
  const asking = new BrowserWindow({ show: false });

  trustAppWindow(asking);

  await asking.loadURL("http://127.0.0.1:1/");
  const refs = await previewsThatFail(asking.webContents, 3);

  expect(BrowserWindow.getAllWindows()).toEqual([asking]);
  await expectCollected(refs);

  unregister();
  expect(listenerCounts(ipcMain)).toEqual(before.ipcMain);
  expect(ipcMain.handlers.size).toBe(before.handlers);
});

test("a preview whose asking window goes stops, destroys its offscreen window and leaves nothing on the asker", async () => {
  const unregister = registerCanvasPreview();
  const asking = new BrowserWindow({ show: false });

  trustAppWindow(asking);

  await asking.loadURL("http://127.0.0.1:1/");
  const listening = listenerCounts(asking.webContents);
  const before = new Set(BrowserWindow.getAllWindows());
  const run = Promise.resolve(
    ipcMain.invoke(CANVAS_PREVIEW_CHANNELS.preview, asking.webContents, {
      id: "canvas-stalled",
      ...REQUEST,
    }),
  );
  const preview = BrowserWindow.getAllWindows().find((window) => !before.has(window));

  if (preview === undefined) throw new Error("no preview window");
  Object.assign(preview.webContents, { executeJavaScript: () => new Promise(() => undefined) });

  asking.close();

  const ended = await Promise.race([
    run.then(
      () => "rendered",
      (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
    ),
    nextTask(500).then(() => "still running"),
  ]);

  expect(ended).toMatch(/The preview was stopped/u);
  expect(preview.isDestroyed()).toBe(true);
  expect(BrowserWindow.getAllWindows()).toEqual([]);
  expect(listenerCounts(asking.webContents)).toEqual(listening);
  unregister();
});
