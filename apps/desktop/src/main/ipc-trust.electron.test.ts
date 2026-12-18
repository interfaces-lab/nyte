import { BrowserWindow } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { askAsStrangers } from "../../test/untrusted-ipc.ts";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { CODE_CHANNELS } from "../shared/code-contract.ts";
import { startBrowserHost } from "./browser/browser-host.ts";
import { registerCanvasPreview } from "./canvas-preview.ts";
import { startCodeWindows } from "./code-windows.ts";
import { registerOsVerbs } from "./os-verbs.ts";
import { trustAppWindow } from "./trusted-sender.ts";

afterEach(() => {
  resetElectron();
});

function everyVerb() {
  const asked = {
    createWindow: vi.fn(() => new BrowserWindow({ show: false })),
    onWindowReady: vi.fn(),
    openSettings: vi.fn(),
    keepTheme: vi.fn(() => Promise.resolve()),
    createCode: vi.fn(() => new BrowserWindow({ show: false })),
    openNyte: vi.fn(),
  };
  const verbs = {
    createWindow: asked.createWindow,
    checkForUpdates: () => Promise.resolve({ status: "idle" as const }),
    getAppInfo: () => ({
      name: "Nyte",
      version: "0.0.0",
      os: "macOS",
      arch: "arm64",
      electron: "0",
      chrome: "0",
    }),
    keepTheme: asked.keepTheme,
    onWindowReady: asked.onWindowReady,
    onZoomUpdated: () => undefined,
    openSettings: asked.openSettings,
  };
  const codePorts = { create: asked.createCode, openNyte: asked.openNyte, home: "" };
  const stops = [registerOsVerbs(verbs), registerCanvasPreview()];
  const host = startBrowserHost();

  startCodeWindows(codePorts);

  return {
    asked,
    host,
    stop: () => {
      host.stop();
      for (const stop of stops) stop();
    },
  };
}

const ARGUMENTS: Readonly<Record<string, readonly unknown[]>> = {
  [SHELL_CHANNELS.openExternal]: ["https://example.com/"],
  [SHELL_CHANNELS.revealInFolder]: ["/etc/passwd"],
  [SHELL_CHANNELS.writeClipboardText]: ["copied"],
  [SHELL_CHANNELS.setTheme]: ["dark"],
  "nyte-shell:open-settings": ["general"],
  [CODE_CHANNELS.open]: ["/tmp/repo"],
  [CODE_CHANNELS.openNyte]: ["chat_1"],
  [CODE_CHANNELS.dragMove]: [{ dragId: "drag_1", folder: "/tmp/repo", label: "a.ts" }],
};

test("main answers no IPC from a Browser tab's page or a window's subframe, and acts on none of it", async () => {
  const { asked, host, stop } = everyVerb();
  const window = new BrowserWindow({ show: false });

  trustAppWindow(window);
  host.hostWindow(window);
  const before = BrowserWindow.getAllWindows().length;

  expect(await askAsStrangers(window, ARGUMENTS)).toEqual([]);
  expect(BrowserWindow.getAllWindows()).toHaveLength(before);
  for (const call of Object.values(asked)) expect(call).not.toHaveBeenCalled();

  ipcMain.sendFrom(CODE_CHANNELS.open, window.webContents, undefined, "/tmp/repo");
  expect(asked.createCode).toHaveBeenCalledOnce();
  await expect(
    Promise.resolve(ipcMain.invoke(SHELL_CHANNELS.setTheme, window.webContents, "dark")),
  ).resolves.toBeUndefined();
  expect(asked.keepTheme).toHaveBeenCalledWith("dark");
  stop();
});
