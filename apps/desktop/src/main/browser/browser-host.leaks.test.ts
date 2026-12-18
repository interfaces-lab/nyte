import { BrowserWindow } from "electron";
import { afterEach, expect, test } from "vitest";
import { expectCollected } from "../../../test/collectable.ts";
import { app, fakeGuest, ipcMain, resetElectron, session } from "../../../test/fake-electron.ts";
import { listenerCounts } from "../../../test/listener-counts.ts";
import { BROWSER_CHANNELS } from "../../shared/browser-contract.ts";
import { trustAppWindow } from "../trusted-sender.ts";
import { startBrowserHost } from "./browser-host.ts";
import type { BrowserHost } from "./browser-host.ts";

const GUEST_PARTITION = "persist:nyte-agent";

afterEach(() => {
  resetElectron();
});

interface Hosted {
  readonly refs: Record<string, WeakRef<object>>;
  readonly guests: readonly { destroy(): void }[];
  readonly window: { close(): void };
}

async function windowWithTabs(host: BrowserHost, tabs: readonly string[]): Promise<Hosted> {
  const window = new BrowserWindow({ show: false });
  const guests: { destroy(): void }[] = [];

  trustAppWindow(window);
  const refs: Record<string, WeakRef<object>> = { window: new WeakRef(window) };

  host.hostWindow(window);
  for (const tab of tabs) {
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
    expect(host.surfaces.surface(tab)?.guest).toBe(guest);
    refs[`${tab}'s guest`] = new WeakRef(guest);
    guests.push(guest);
    refs[`${tab}'s page`] = new WeakRef(host.surfaces.surface(tab) ?? {});
  }

  return { refs, guests, window };
}

async function openAndClose(
  host: BrowserHost,
  tabs: readonly string[],
): Promise<Record<string, WeakRef<object>>> {
  const hosted = await windowWithTabs(host, tabs);

  hosted.window.close();
  for (const tab of tabs) expect(host.surfaces.surface(tab)).toBeUndefined();

  return hosted.refs;
}

async function guestGoes(
  host: BrowserHost,
  tab: string,
): Promise<{ readonly guest: WeakRef<object>; readonly window: { close(): void } }> {
  const hosted = await windowWithTabs(host, [tab]);

  hosted.guests[0]?.destroy();
  expect(host.surfaces.surface(tab)?.guest).toBeUndefined();
  expect(host.surfaces.surface(tab)).toBeDefined();

  return { guest: hosted.refs[`${tab}'s guest`] ?? new WeakRef({}), window: hosted.window };
}

function shared(): Record<string, Record<string, number>> {
  return {
    ipcMain: listenerCounts(ipcMain),
    app: listenerCounts(app),
    "guest session": listenerCounts(session.fromPartition(GUEST_PARTITION)),
  };
}

test("windows that hosted Browser tabs leave no page, guest or listener behind once they close", async () => {
  const before = { ipcMain: listenerCounts(ipcMain), handlers: ipcMain.handlers.size };
  const host = startBrowserHost();
  await openAndClose(host, ["warm"]);
  const settled = shared();
  const refs: Record<string, WeakRef<object>> = {};

  for (let index = 0; index < 4; index += 1) {
    Object.assign(
      refs,
      await openAndClose(host, [`tab-${String(index)}-a`, `tab-${String(index)}-b`]),
    );
  }

  expect(shared()).toEqual(settled);
  await expectCollected(refs);

  host.stop();
  expect(listenerCounts(ipcMain)).toEqual(before.ipcMain);
  expect(ipcMain.handlers.size).toBe(before.handlers);
});

test("a guest that goes while its window stays is let go, and its page waits for another", async () => {
  const host = startBrowserHost();
  const { guest, window } = await guestGoes(host, "tab-1");

  await expectCollected({ guest });
  window.close();
  host.stop();
});

async function stoppedHost(tab: string): Promise<WeakRef<object>> {
  const host = startBrowserHost();
  const hosted = await windowWithTabs(host, [tab]);

  hosted.window.close();
  host.stop();

  return new WeakRef(host.surfaces);
}

test("a stopped host leaves nothing on the guest session, so its pages can go", async () => {
  const guestSession = session.fromPartition(GUEST_PARTITION);
  const before = listenerCounts(guestSession);
  const first = await stoppedHost("tab-1");
  const second = await stoppedHost("tab-2");

  expect(listenerCounts(guestSession)).toEqual(before);
  await expectCollected({ "the first host's pages": first, "the second host's pages": second });
});

test("a reset Electron hands out fresh sessions", () => {
  session.fromPartition(GUEST_PARTITION).on("will-download", () => undefined);
  resetElectron();

  expect(listenerCounts(session.fromPartition(GUEST_PARTITION))).toEqual({});
});
