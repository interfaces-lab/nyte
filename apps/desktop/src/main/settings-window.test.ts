import { expect, test } from "vitest";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { keptBounds, SETTINGS_WINDOW, startSettingsWindow } from "./settings-window.ts";
import type { SettingsWindowHandle, SettingsWindowStart } from "./settings-window.ts";
import type { Rect } from "./code-window-layout.ts";

const SCREEN: Rect = { x: 0, y: 0, width: 1728, height: 1080 };

class FakeWindow implements SettingsWindowHandle {
  readonly sent: [string, ...unknown[]][] = [];
  readonly calls: string[] = [];
  destroyed = false;
  minimized = false;
  bounds: Rect = { x: 100, y: 80, width: 1000, height: 720 };
  private readonly listeners = new Map<string, (() => void)[]>();
  readonly webContents = {
    send: (channel: string, ...args: unknown[]): void => {
      this.sent.push([channel, ...args]);
    },
  };

  isDestroyed(): boolean {
    return this.destroyed;
  }

  isMinimized(): boolean {
    return this.minimized;
  }

  restore(): void {
    this.calls.push("restore");
    this.minimized = false;
  }

  show(): void {
    this.calls.push("show");
  }

  focus(): void {
    this.calls.push("focus");
  }

  getNormalBounds(): Rect {
    return this.bounds;
  }

  on(event: string, listener: () => void): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);

    return this;
  }

  close(): void {
    for (const listener of this.listeners.get("close") ?? []) listener();
    this.destroyed = true;
    for (const listener of this.listeners.get("closed") ?? []) listener();
  }
}

function settingsWindow(kept?: string) {
  const made: { readonly start: SettingsWindowStart; readonly window: FakeWindow }[] = [];
  const store = { text: kept };
  const settings = startSettingsWindow({
    create: (start) => {
      const window = new FakeWindow();

      made.push({ start, window });

      return window;
    },
    kept: () => store.text,
    keep: (text) => {
      store.text = text;
    },
    workAreas: () => [SCREEN],
  });

  return { settings, made, store };
}

test("opening it again brings the one window to the front, on the page asked for", () => {
  const { settings, made } = settingsWindow();

  settings.open("providers");
  const [first] = made;

  expect(first?.start.query).toEqual({ page: "providers" });
  expect(first?.start.title).toBe("Settings");
  expect(first?.start.bounds).toEqual({ width: 1000, height: 720 });
  if (first === undefined) throw new Error("no window");

  settings.ready(first.window);
  first.window.minimized = true;
  settings.open("server");
  settings.open();

  expect(made).toHaveLength(1);
  expect(first.window.calls).toEqual(["restore", "show", "focus", "show", "focus"]);
  expect(first.window.sent).toEqual([[SHELL_CHANNELS.onSettingsPage, "server"]]);
  expect(settings.has(first.window)).toBe(true);
});

test("a page asked for while the window loads reaches it once it is ready", () => {
  const { settings, made } = settingsWindow();

  settings.open();
  settings.open("usage");
  const window = made[0]?.window;

  if (window === undefined) throw new Error("no window");
  expect(made[0]?.start.query).toEqual({});
  expect(window.sent).toEqual([]);
  expect(window.calls).toEqual([]);

  settings.ready(window);

  expect(window.sent).toEqual([[SHELL_CHANNELS.onSettingsPage, "usage"]]);
});

test("closing it keeps its bounds, and the next one opens where it was", () => {
  const { settings, made, store } = settingsWindow();

  settings.open();
  const first = made[0]?.window;

  if (first === undefined) throw new Error("no window");
  first.bounds = { x: 200, y: 120, width: 900, height: 640 };
  first.close();

  expect(settings.has(first)).toBe(false);
  expect(JSON.parse(store.text ?? "")).toEqual(first.bounds);

  settings.open("agents");

  expect(made).toHaveLength(2);
  expect(made[1]?.start.bounds).toEqual(first.bounds);
});

test("kept bounds come back only when they parse, fit the minimum and sit on a display", () => {
  const kept = (rect: unknown): string => JSON.stringify(rect);

  expect(keptBounds(undefined, [SCREEN])).toBeUndefined();
  expect(keptBounds("{", [SCREEN])).toBeUndefined();
  expect(keptBounds(kept({ x: 0, y: 0, width: 300, height: 300 }), [SCREEN])).toBeUndefined();
  expect(keptBounds(kept({ x: 4000, y: 0, width: 1000, height: 720 }), [SCREEN])).toBeUndefined();
  expect(keptBounds(kept({ x: 1200, y: 600, width: 1000, height: 720 }), [SCREEN])).toEqual({
    x: SCREEN.width - 1000,
    y: SCREEN.height - 720,
    width: 1000,
    height: 720,
  });
  expect(SETTINGS_WINDOW.minWidth).toBeLessThan(SETTINGS_WINDOW.width);
});

test("a page asked for after the window's renderer crashed waits for the page that loads again", () => {
  const { settings, made } = settingsWindow();

  settings.open("general");
  const window = made[0]?.window;

  if (window === undefined) throw new Error("no window");
  settings.ready(window);
  settings.lost(window);
  settings.open("updates");
  expect(window.sent).toEqual([]);

  settings.ready(window);
  expect(window.sent).toEqual([[SHELL_CHANNELS.onSettingsPage, "updates"]]);
});

test("closing it while minimized off every display keeps the bounds it had before", () => {
  const { settings, made, store } = settingsWindow();

  settings.open();
  const first = made[0]?.window;

  if (first === undefined) throw new Error("no window");
  first.bounds = { x: 200, y: 120, width: 900, height: 640 };
  first.close();
  settings.open();
  const second = made[1]?.window;

  if (second === undefined) throw new Error("no second window");
  second.minimized = true;
  second.bounds = { x: -32_000, y: -32_000, width: 900, height: 640 };
  second.close();

  expect(JSON.parse(store.text ?? "")).toEqual({ x: 200, y: 120, width: 900, height: 640 });
});
