import { BrowserWindow } from "electron";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { previewUrl } from "../shared/file-preview.ts";
import { registerOsVerbs, safeExternalUrl } from "./os-verbs.ts";
import { trustAppWindow } from "./trusted-sender.ts";

afterEach(() => {
  resetElectron();
});

function osVerbs(openPath: (path: string) => void): () => void {
  return registerOsVerbs({
    createWindow: () => new BrowserWindow({ show: false }),
    checkForUpdates: () => Promise.resolve({ status: "idle" }),
    getAppInfo: () => ({
      name: "Nyte",
      version: "0.0.0",
      os: "macOS",
      arch: "arm64",
      electron: "0",
      chrome: "0",
    }),
    keepTheme: () => Promise.resolve(),
    onWindowReady: () => undefined,
    onUnsaved: () => undefined,
    onZoomUpdated: () => undefined,
    openSettings: () => undefined,
    openPath,
  });
}

describe("safeExternalUrl", () => {
  test("opens web pages and previewed HTML files, and refuses everything else", () => {
    expect(safeExternalUrl("https://a.test/x")).toBe("https://a.test/x");
    expect(safeExternalUrl(previewUrl({ folder: "/Users/ada/My Site", path: "docs/" }))).toBe(
      "file:///Users/ada/My%20Site/docs/index.html",
    );
    expect(() => safeExternalUrl(previewUrl({ folder: "/w", path: "run.command" }))).toThrow(
      "Only http and https URLs can be opened",
    );
    expect(() => safeExternalUrl("file:///Applications/Calculator.app")).toThrow(
      "Only http and https URLs can be opened",
    );
  });
});

describe("openPath", () => {
  test("hands an absolute path to Open With, and refuses anything else", async () => {
    const openPath = vi.fn();
    const stop = osVerbs(openPath);
    const window = new BrowserWindow({ show: false });
    const ask = async (path: unknown): Promise<unknown> =>
      ipcMain.invoke(SHELL_CHANNELS.openPath, window.webContents, path);

    trustAppWindow(window);

    await ask("/Users/ada/.agents/skills/unslop/SKILL.md");
    expect(openPath).toHaveBeenCalledWith("/Users/ada/.agents/skills/unslop/SKILL.md");

    await expect(ask("unslop/SKILL.md")).rejects.toThrow("Path must be an absolute path");
    await expect(ask(7)).rejects.toThrow("Path must be an absolute path");
    expect(openPath).toHaveBeenCalledOnce();
    stop();
  });
});
