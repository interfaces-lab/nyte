import { BrowserWindow } from "electron";
import type { BaseWindow, MessageBoxOptions } from "electron";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetElectron } from "../../test/fake-electron.ts";
import { recoverWindow } from "./renderer-recovery.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetElectron();
});

function watchWindow() {
  const window = new BrowserWindow();
  const contents = window.webContents;
  const gone = vi.fn();
  const reloads: number[] = [];
  const prompt = vi.fn(async (..._args: [BaseWindow, MessageBoxOptions] | [MessageBoxOptions]) => ({
    response: 1,
    checkboxChecked: false,
  }));
  const navigate = () =>
    contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });

  Object.assign(contents, {
    reload() {
      reloads.push(Date.now());
      navigate();
    },
  });
  const stop = recoverWindow(window, { showMessageBox: prompt }, gone);

  return {
    window,
    contents,
    gone,
    reloads,
    prompt,
    navigate,
    stop,
    crash: (reason = "crashed") =>
      contents.emit("render-process-gone", {}, { reason, exitCode: 5 }),
  };
}

test("a crash marks the page unavailable and reloads it half a second later", () => {
  const { crash, gone, reloads } = watchWindow();
  const start = Date.now();

  crash();
  expect(gone).toHaveBeenCalledOnce();
  expect(console.error).toHaveBeenCalledWith(
    "Renderer exited",
    expect.objectContaining({ reason: "crashed", exitCode: 5 }),
  );
  expect(reloads).toHaveLength(0);
  vi.advanceTimersByTime(500);
  expect(reloads).toEqual([start + 500]);
});

test("a manual reload cancels the pending retry without spending a retry", () => {
  const { crash, navigate, reloads, contents } = watchWindow();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    crash();
    navigate();
    vi.advanceTimersByTime(500);
    expect(reloads).toHaveLength(0);
  }
  crash();
  contents.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
  contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
  vi.advanceTimersByTime(500);
  expect(reloads).toHaveLength(1);
});

test.each([
  { choice: "Wait", response: 1, retryAt: 60_500 },
  { choice: "Reload Now", response: 0, retryAt: 1800 },
])("after three retries the window honors $choice", async ({ response, retryAt }) => {
  const { window, prompt, crash, reloads } = watchWindow();
  const start = Date.now();

  prompt.mockResolvedValue({ response, checkboxChecked: false });
  for (let i = 0; i < 3; i += 1) {
    crash("oom");
    vi.advanceTimersByTime(600);
  }
  expect(reloads.map((at) => at - start)).toEqual([500, 1100, 1700]);
  crash("oom");
  expect(prompt).toHaveBeenCalledExactlyOnceWith(
    window,
    expect.objectContaining({ buttons: ["Reload Now", "Wait"] }),
  );
  const signal = prompt.mock.calls[0]?.[1]?.signal;
  expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(signal?.aborted).toBe(true);
  expect(reloads).toHaveLength(4);
  expect(reloads[3]).toBe(start + retryAt);
});

test("a clean exit or a destroyed window never reloads", () => {
  const { window, gone, crash, reloads } = watchWindow();

  crash("clean-exit");
  vi.advanceTimersByTime(1000);
  expect(gone).toHaveBeenCalledOnce();
  expect(reloads).toHaveLength(0);
  crash();
  window.destroy();
  vi.advanceTimersByTime(1000);
  expect(reloads).toHaveLength(0);
});

test("cleanup after close never reads the destroyed window's webContents", () => {
  const { window, contents, stop } = watchWindow();

  window.destroy();
  Object.defineProperty(window, "webContents", {
    get() {
      throw new TypeError("Object has been destroyed");
    },
  });
  expect(stop).not.toThrow();
  expect(contents.listenerCount("render-process-gone")).toBe(0);
  expect(contents.listenerCount("did-start-navigation")).toBe(0);
});
