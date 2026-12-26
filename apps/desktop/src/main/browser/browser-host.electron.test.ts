import { BrowserWindow } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { fakeGuest, ipcMain, resetElectron } from "../../../test/fake-electron.ts";
import { BROWSER_CHANNELS } from "../../shared/browser-contract.ts";
import { trustAppWindow } from "../trusted-sender.ts";
import { REOPEN_MS } from "./browser.ts";
import { startBrowserHost } from "./browser-host.ts";
import type { BrowserHost } from "./browser-host.ts";

const GUEST_PARTITION = "persist:nyte-agent";

afterEach(() => {
  vi.useRealTimers();
  resetElectron();
});

function hostWindow(host: BrowserHost): BrowserWindow {
  const window = new BrowserWindow({ show: false });

  trustAppWindow(window);
  host.hostWindow(window);

  return window;
}

async function openTab(host: BrowserHost, window: BrowserWindow, tab: string): Promise<void> {
  await ipcMain.invoke(BROWSER_CHANNELS.open, window.webContents, {
    surface: tab,
    url: `https://example.com/${tab}`,
  });
  const guest = fakeGuest(window.webContents, GUEST_PARTITION);

  await ipcMain.invoke(BROWSER_CHANNELS.attach, window.webContents, {
    surface: tab,
    webContentsId: guest.id,
    generation: host.surfaces.surface(tab)?.generation ?? -1,
  });
}

function reload(browser: BrowserHost, window: BrowserWindow, tabs: readonly string[]): void {
  for (const tab of tabs) browser.surfaces.surface(tab)?.guest?.close();
  window.webContents.emit("did-navigate");
}

test("a reloaded window's page gets its Browser tabs back on new guests, and a tab it doesn't open again goes", async () => {
  vi.useFakeTimers();
  const browser = startBrowserHost(undefined);
  const window = hostWindow(browser);

  await openTab(browser, window, "kept");
  await openTab(browser, window, "dropped");
  const before = browser.surfaces.surface("kept")?.generation ?? -1;

  reload(browser, window, ["kept", "dropped"]);

  const guests = await ipcMain.invoke(BROWSER_CHANNELS.guests, window.webContents);

  expect(guests).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ surface: "kept" }),
      expect.objectContaining({ surface: "dropped" }),
    ]),
  );
  const kept = browser.surfaces.surface("kept");

  expect(kept?.guest).toBeUndefined();
  expect(kept?.generation).toBeGreaterThan(before);
  expect(kept?.address).toBe("https://example.com/kept");

  await openTab(browser, window, "kept");
  expect(browser.surfaces.surface("kept")?.guest).toBeDefined();

  vi.advanceTimersByTime(REOPEN_MS);
  expect(browser.surfaces.surface("kept")).toBeDefined();
  expect(browser.surfaces.surface("dropped")).toBeUndefined();

  window.close();
  expect(browser.surfaces.surface("kept")).toBeUndefined();
  browser.stop();
});

test("a page an agent holds stays on a reloaded window for its next page", async () => {
  const browser = startBrowserHost(undefined);
  const window = hostWindow(browser);
  const page = browser.surfaces.retain("agent", { kind: "session", session: "chat_1" });

  browser.surfaces.place(page);
  expect(page.host?.id).toBe(window.webContents.id);

  reload(browser, window, ["agent"]);

  expect(browser.surfaces.surface("agent")).toBe(page);
  expect(page.host?.id).toBe(window.webContents.id);
  expect(await ipcMain.invoke(BROWSER_CHANNELS.guests, window.webContents)).toEqual([
    expect.objectContaining({ surface: "agent" }),
  ]);

  window.close();
  browser.stop();
});

test("a window that closes while its page reloads lets its tabs go at once", async () => {
  vi.useFakeTimers();
  const browser = startBrowserHost(undefined);
  const window = hostWindow(browser);

  await openTab(browser, window, "kept");
  reload(browser, window, ["kept"]);
  window.close();

  expect(browser.surfaces.surface("kept")).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
  browser.stop();
});

test("a shared tab reaches only its folder's agents, under a new name each time it is shared", async () => {
  const browser = startBrowserHost(undefined);
  const window = hostWindow(browser);
  const share = (shared: boolean) =>
    ipcMain.invoke(BROWSER_CHANNELS.share, window.webContents, { surface: "tab", shared });
  const named = (folder: string) =>
    browser.surfaces.sharedWith(folder).map((surface) => surface.shared);

  await ipcMain.invoke(BROWSER_CHANNELS.open, window.webContents, {
    surface: "tab",
    url: "https://example.com/",
    owner: "/repo",
  });
  expect(named("/repo")).toEqual([]);

  await share(true);
  expect(named("/repo")).toEqual(["t1"]);
  expect(named("/other")).toEqual([]);

  await share(false);
  expect(named("/repo")).toEqual([]);
  await share(true);
  expect(named("/repo")).toEqual(["t2"]);

  await ipcMain.invoke(BROWSER_CHANNELS.close, window.webContents, { surface: "tab" });
  expect(named("/repo")).toEqual([]);
  window.close();
  browser.stop();
});

test("a page an agent opened keeps its visits under the folder of its chat", async () => {
  const saving = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const browser = startBrowserHost(undefined);
  const window = hostWindow(browser);
  const page = browser.surfaces.retain(
    "agent",
    { kind: "session", session: "chat_1" },
    { kind: "project", path: "/repo" },
  );

  browser.surfaces.remember(page, "https://agent.test/");
  const visits = (owner: string | null) =>
    ipcMain.invoke(BROWSER_CHANNELS.history, window.webContents, { owner });

  await vi.waitFor(async () =>
    expect(await visits("/repo")).toEqual([
      expect.objectContaining({ url: "https://agent.test/" }),
    ]),
  );
  expect(await visits(null)).toEqual([]);
  window.close();
  browser.stop();
  saving.mockRestore();
});
