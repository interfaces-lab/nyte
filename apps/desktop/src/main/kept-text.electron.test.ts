import { BrowserWindow } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { ipcMain, resetElectron } from "../../test/fake-electron.ts";
import { KEPT_TEXT_CHANNEL, SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { askWindows } from "./kept-text.ts";
import { trustAppWindow } from "./trusted-sender.ts";

afterEach(() => {
  vi.useRealTimers();
  resetElectron();
});

function windowThat(answers: (ask: unknown) => readonly unknown[] | undefined): BrowserWindow {
  const window = new BrowserWindow({ show: false });

  trustAppWindow(window);
  vi.spyOn(window.webContents, "send").mockImplementation((channel: string, ask: unknown) => {
    const answer = answers(ask);

    expect(channel).toBe(SHELL_CHANNELS.onKeptTextAsk);
    if (answer === undefined) return;
    queueMicrotask(() =>
      ipcMain.sendFrom(KEPT_TEXT_CHANNEL, window.webContents, undefined, ...answer),
    );
  });

  return window;
}

const TEXT = { folder: "/work", path: "a.ts", text: "typed", store: "studio" };

test("every window says what text it alone has", async () => {
  const other = { ...TEXT, path: "b.ts" };
  const windows = [windowThat((ask) => [ask, [TEXT, other]]), windowThat((ask) => [ask, []])];

  await expect(askWindows(windows)).resolves.toEqual({ texts: [TEXT, other], silent: false });
  await expect(askWindows([])).resolves.toEqual({ texts: [], silent: false });
  expect(ipcMain.listenerCount(KEPT_TEXT_CHANNEL)).toBe(0);
});

test("a window that doesn't answer, or answers something else, may have more", async () => {
  vi.useFakeTimers();
  const others = [
    windowThat(() => undefined),
    windowThat(() => [0, [{ ...TEXT, path: "earlier.ts" }]]),
    windowThat((ask) => [ask, ["/work/odd.ts"]]),
  ];

  for (const other of others) {
    const asked = askWindows([other, windowThat((ask) => [ask, [TEXT]])]);

    await vi.advanceTimersByTimeAsync(1000);
    await expect(asked).resolves.toEqual({ texts: [TEXT], silent: true });
  }
});
