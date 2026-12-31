import { BrowserWindow, Menu } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { frontOrder } from "./front-order.ts";
import { trustAppWindow } from "./trusted-sender.ts";
import { startWindowMenus } from "./window-menus.ts";

afterEach(() => {
  resetElectron();
});

test("the menu bar follows the window in front, and dims what needs one when none is left", () => {
  const windowsInFront = frontOrder();
  const [first, code] = [new BrowserWindow(), new BrowserWindow()];
  let custom = false;
  const restore = vi.fn();
  const openSettings = vi.fn();
  const menus = startWindowMenus({
    platform: "darwin",
    name: "Nyte",
    about: vi.fn(),
    checkForUpdates: vi.fn(),
    openSettings,
    openLink: vi.fn(),
    frontend: { choose: vi.fn(), restore, active: () => custom },
    app: { dispatch: vi.fn(), newWindow: vi.fn() },
    code: { openNyte: vi.fn(), zoom: vi.fn() },
    codeWindows: { has: (window) => window === code, command: vi.fn(), newWindow: vi.fn() },
    settingsWindow: { has: () => false, openWindows: () => BrowserWindow.getAllWindows() },
    windowsInFront,
  });
  const read = (id: string) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);

    return item && [item.label, item.enabled];
  };

  for (const window of [code, first]) {
    trustAppWindow(window);
    windowsInFront.follow(window);
  }
  for (const item of menus.updateItems) item.enabled = false;
  const help = Menu.getApplicationMenu()?.items.find((item) => item.role === "help");
  const frontend = help?.submenu?.items.find((item) => item.label === "Frontend");

  frontend?.submenu?.items
    .find((item) => item.label === "Development Server…")
    ?.click(undefined, undefined, undefined);
  expect(openSettings).toHaveBeenCalledWith("frontend");
  expect(read("restore-frontend")).toEqual(["Restore Default Frontend", false]);
  custom = true;
  ipcMain.sendFrom(SHELL_CHANNELS.setMenuState, first.webContents, undefined, {
    off: ["next-chat", "restore-frontend"],
    names: { "archive-chat": "Unarchive Chat", "restore-frontend": "Hidden" },
  });
  expect(read("restore-frontend")).toEqual(["Restore Default Frontend", true]);
  expect(read("archive-chat")).toEqual(["Unarchive Chat", true]);
  expect(read("next-chat")).toEqual(["Next Chat", false]);

  first.close();
  menus.refresh();
  expect(read("archive-chat")).toBeNull();
  expect(read("save")).toEqual(["Save", true]);
  expect(read("restore-frontend")).toEqual(["Restore Default Frontend", true]);

  code.close();
  menus.refresh();
  expect(read("archive-chat")).toEqual(["Archive Chat", false]);
  expect(read("new-chat")).toEqual(["New Chat", true]);
  expect(read("check-for-updates")).toEqual(["Check for Updates…", false]);
  expect(read("restore-frontend")).toEqual(["Restore Default Frontend", true]);
  Menu.getApplicationMenu()
    ?.getMenuItemById("restore-frontend")
    ?.click(undefined, undefined, undefined);
  expect(restore).toHaveBeenCalledOnce();
});
