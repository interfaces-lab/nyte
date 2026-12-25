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
  const general = generalSettingsStore(
    "/nowhere/general.json",
    () => "{}",
    () => Promise.resolve(),
  );
  const stop = registerSettingsVerbs({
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
  const window = new BrowserWindow({ show: false });

  trustAppWindow(window);

  expect(
    await askAsStrangers(window, {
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
