/* oxlint-disable unicorn/prefer-event-target -- it stands in for a Node stream or an Electron emitter, which are EventEmitters */
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { recoverRenderer } from "./renderer-recovery.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function fakeWindow() {
  const webContents = new EventEmitter();
  let destroyed = false;

  return {
    webContents,
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true;
    },
    crash: (reason: string) => webContents.emit("render-process-gone", {}, { reason, exitCode: 1 }),
  };
}

test("a page whose renderer crashes is no longer ready, and loads again half a second later", () => {
  const window = fakeWindow();
  const gone = vi.fn();
  const reload = vi.fn();

  recoverRenderer(window, { gone, reload });
  window.crash("crashed");

  expect(gone).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  expect(reload).toHaveBeenCalledOnce();
});

test("a renderer that keeps crashing loads at most three times a minute, and never gives up", () => {
  const window = fakeWindow();
  const reloads: number[] = [];

  recoverRenderer(window, { gone: () => undefined, reload: () => reloads.push(Date.now()) });
  const start = Date.now();

  for (let crash = 0; crash < 4; crash += 1) {
    window.crash("oom");
    vi.advanceTimersByTime(600);
  }
  expect(reloads.map((at) => at - start)).toEqual([500, 1100, 1700]);

  vi.advanceTimersByTime(60_000);
  expect(reloads).toHaveLength(4);
  expect((reloads[3] ?? 0) - start).toBe(60_500);
});

test("a renderer that ended cleanly, or a window that is gone, isn't loaded again", () => {
  const window = fakeWindow();
  const gone = vi.fn();
  const reload = vi.fn();
  const stop = recoverRenderer(window, { gone, reload });

  window.crash("clean-exit");
  vi.advanceTimersByTime(1000);
  expect(gone).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();

  window.crash("crashed");
  window.destroy();
  vi.advanceTimersByTime(1000);
  expect(reload).not.toHaveBeenCalled();

  stop();
  expect(window.webContents.listenerCount("render-process-gone")).toBe(0);
});

test("stopping once the window has closed leaves its page alone, as Electron's closed window throws on it", () => {
  const contents = new EventEmitter();
  let closed = false;
  const window = {
    isDestroyed: () => closed,
    get webContents() {
      if (closed) throw new TypeError("Object has been destroyed");

      return contents;
    },
  };

  const stop = recoverRenderer(window, { gone: () => undefined, reload: () => undefined });

  closed = true;

  expect(stop).not.toThrow();
  expect(contents.listenerCount("render-process-gone")).toBe(0);
});
