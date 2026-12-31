import { BrowserWindow } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { askAsStrangers } from "../../test/untrusted-ipc.ts";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { generalSettingsStore } from "./general-settings.ts";
import { registerSettingsVerbs } from "./settings-verbs.ts";
import { trustAppWindow } from "./trusted-sender.ts";

afterEach(() => {
  resetElectron();
});

test("the General, Updates and Server pages' verbs answer only a Nyte window's main frame", async () => {
  const claim = vi.fn(() => Promise.resolve({ kind: "nyte" as const }));
  const setChannel = vi.fn(() => Promise.resolve());
  const restart = vi.fn(() => Promise.resolve());
  const stopServer = vi.fn(() => Promise.resolve());
  const openNyte = vi.fn();
  const frontend = {
    current: { kind: "default" as const },
    choose: vi.fn(async () => undefined),
    restore: vi.fn(async () => undefined),
  };
  const window = new BrowserWindow({ show: false });
  const general = generalSettingsStore(
    "/nowhere/general.json",
    () => "{}",
    () => Promise.resolve(),
  );
  const stop = registerSettingsVerbs({
    frontend: (sender) => (sender === window ? frontend : undefined),
    general,
    defaultApp: { read: () => Promise.resolve({ kind: "nyte" }), claim },
    updates: () =>
      Promise.resolve({
        updates: () => ({ version: "0.0.0", channel: "stable", state: { kind: "idle" } }),
        check: () => Promise.resolve(),
        restart: () => Promise.resolve(),
        setChannel,
      }),
    server: {
      found: () => Promise.resolve({}),
      update: () => ({ kind: "current" }),
      restart,
      stop: stopServer,
      start: () => Promise.resolve(),
    },
    openNyte,
  });
  trustAppWindow(window);

  expect(
    await askAsStrangers(window, {
      [SHELL_CHANNELS.setFrontend]: [{ kind: "default" }],
      [SHELL_CHANNELS.setGeneralSettings]: [{ openIn: "code" }],
      [SHELL_CHANNELS.setUpdateChannel]: ["nightly"],
      [SHELL_CHANNELS.restartServer]: [],
      [SHELL_CHANNELS.stopServer]: [],
      [SHELL_CHANNELS.restartOnboarding]: [],
    }),
  ).toEqual([]);
  expect(claim).not.toHaveBeenCalled();
  expect(restart).not.toHaveBeenCalled();
  expect(stopServer).not.toHaveBeenCalled();
  expect(openNyte).not.toHaveBeenCalled();
  expect(setChannel).not.toHaveBeenCalled();
  expect(general.get().openIn).not.toBe("code");
  const other = new BrowserWindow();
  const server = { kind: "server", url: "http://localhost:5173" };

  trustAppWindow(other);
  expect(ipcMain.invoke(SHELL_CHANNELS.getFrontend, other.webContents)).toBeNull();
  expect(() => ipcMain.invoke(SHELL_CHANNELS.setFrontend, other.webContents, server)).toThrow(
    "Only Settings",
  );
  expect(() =>
    ipcMain.invoke(SHELL_CHANNELS.setFrontend, window.webContents, { kind: "server" }),
  ).toThrow("Invalid frontend");
  expect(frontend.choose).not.toHaveBeenCalled();
  expect(frontend.restore).not.toHaveBeenCalled();
  expect(ipcMain.invoke(SHELL_CHANNELS.getFrontend, window.webContents)).toEqual(frontend.current);
  await ipcMain.invoke(SHELL_CHANNELS.setFrontend, window.webContents, server);
  expect(frontend.choose).toHaveBeenCalledWith(server);
  await ipcMain.invoke(SHELL_CHANNELS.setFrontend, window.webContents, { kind: "default" });
  expect(frontend.restore).toHaveBeenCalledOnce();

  await expect(
    Promise.resolve(ipcMain.invoke(SHELL_CHANNELS.setUpdateChannel, window.webContents, "nightly")),
  ).resolves.toBeUndefined();
  expect(setChannel).toHaveBeenCalledWith("nightly");
  await expect(
    Promise.resolve(ipcMain.invoke(SHELL_CHANNELS.findServer, window.webContents)),
  ).resolves.toEqual({});
  await ipcMain.invoke(SHELL_CHANNELS.restartServer, window.webContents);
  expect(restart).toHaveBeenCalledTimes(1);
  await ipcMain.invoke(SHELL_CHANNELS.restartOnboarding, window.webContents);
  expect(general.get().onboarded).toBe(false);
  expect(openNyte).toHaveBeenCalledTimes(1);
  stop();
});
