import { BrowserWindow } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { resetElectron } from "../../../test/fake-electron.ts";
import { hostWindows } from "./host-windows.ts";

afterEach(resetElectron);

test("a page and its redirects can only navigate the main frame within its assigned host", () => {
  const openExternalLink = vi.fn();
  const window = new BrowserWindow();
  const here = "http://127.0.0.1:3010";
  const paired = "http://127.0.0.1:3020";
  const hosts = hostWindows({
    here: () => here,
    customSession: () => undefined,
    openExternalLink,
    appWindows: () => [window],
    front: () => window,
    reveal: vi.fn(),
    create: vi.fn(),
    leaving: vi.fn(),
  });
  const preventDefault = vi.fn();
  const external = "https://example.org/";

  hosts.assign(window, paired);
  hosts.load(window, here);
  expect(window.webContents.getURL()).toBe(paired);
  window.webContents.emit("will-redirect", {
    preventDefault,
    isMainFrame: true,
    url: `${paired}/home`,
  });
  window.webContents.emit("will-redirect", { preventDefault, isMainFrame: false, url: external });
  expect(preventDefault).not.toHaveBeenCalled();
  window.webContents.emit("will-redirect", { preventDefault, isMainFrame: true, url: external });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(openExternalLink).not.toHaveBeenCalled();
  window.webContents.emit("will-navigate", { preventDefault }, external);
  expect(preventDefault).toHaveBeenCalledTimes(2);
  expect(openExternalLink).toHaveBeenCalledWith(external);
});
