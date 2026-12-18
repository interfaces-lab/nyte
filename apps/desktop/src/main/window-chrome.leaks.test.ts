import { BrowserWindow } from "electron";
import { afterEach, expect, test } from "vitest";
import { expectCollected } from "../../test/collectable.ts";
import { nativeTheme, resetElectron, screen } from "../../test/fake-electron.ts";
import { listenerCounts } from "../../test/listener-counts.ts";
import { followSystem } from "./window-chrome.ts";

afterEach(() => {
  resetElectron();
});

function openAndClose(count: number): Record<string, WeakRef<object>> {
  const refs: Record<string, WeakRef<object>> = {};

  for (let index = 0; index < count; index += 1) {
    const window = new BrowserWindow({ show: false });

    followSystem(window, () => undefined);
    window.close();
    refs[`window ${String(index)}`] = new WeakRef(window);
  }

  return refs;
}

test("a window that closes stops following the system's theme and displays, and isn't held by them", async () => {
  const before = { nativeTheme: listenerCounts(nativeTheme), screen: listenerCounts(screen) };
  const open = new BrowserWindow({ show: false });

  followSystem(open, () => undefined);
  expect(nativeTheme.listenerCount("updated")).toBe(1);
  expect(screen.listenerCount("display-metrics-changed")).toBe(1);
  open.close();

  const refs = openAndClose(5);

  expect({ nativeTheme: listenerCounts(nativeTheme), screen: listenerCounts(screen) }).toEqual(
    before,
  );
  await expectCollected(refs);
});
