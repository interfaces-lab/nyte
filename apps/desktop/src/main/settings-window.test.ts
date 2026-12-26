import { expect, test } from "vitest";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { keptBounds } from "./kept-bounds.ts";
import { startSettingsWindow } from "./settings-window.ts";
import type { SettingsWindowHandle, SettingsWindowStart } from "./settings-window.ts";
import type { Rect } from "./code-window-layout.ts";

const LEAST = { width: 720, height: 480 };

const SCREEN: Rect = { x: 0, y: 0, width: 1728, height: 1080 };

class FakeWindow implements SettingsWindowHandle {
  readonly sent: [string, ...unknown[]][] = [];
  readonly calls: string[] = [];
  destroyed = false;
  visible = false;
  minimized = false;
  fullscreen = false;
  bounds: Rect = { x: 100, y: 80, width: 1000, height: 720 };
  private readonly listeners = new Map<string, ((event: { preventDefault(): void }) => void)[]>();
  readonly webContents = {
    send: (channel: string, ...args: unknown[]): void => {
      this.sent.push([channel, ...args]);
    },
  };

  isVisible(): boolean {
    return this.visible;
  }

  isMinimized(): boolean {
    return this.minimized;
  }

  isFullScreen(): boolean {
    return this.fullscreen;
  }

  setFullScreen(fullscreen: boolean): void {
    this.calls.push(fullscreen ? "enter-full-screen" : "leave-full-screen");
  }

  leftFullScreen(): void {
    this.fullscreen = false;
    this.emit("leave-full-screen");
  }

  restore(): void {
    this.calls.push("restore");
    this.minimized = false;
  }

  show(): void {
    this.calls.push("show");
    this.visible = true;
  }

  hide(): void {
    this.calls.push("hide");
    this.visible = false;
  }

  focus(): void {
    this.calls.push("focus");
  }

  getNormalBounds(): Rect {
    return this.bounds;
  }

  center(): void {
    this.calls.push("center");
  }

  on(event: string, listener: (event: { preventDefault(): void }) => void): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);

    return this;
  }

  once(event: string, listener: () => void): this {
    return this.on(event, listener);
  }

  private emit(event: string): boolean {
    let prevented = false;

    for (const listener of this.listeners.get(event) ?? []) {
      listener({
        preventDefault: () => {
          prevented = true;
        },
      });
    }

    return prevented;
  }

  close(): void {
    if (this.emit("close")) return;
    this.destroyed = true;
    this.emit("closed");
  }
}

function settingsWindow(kept?: string) {
  const made: { readonly start: SettingsWindowStart; readonly window: FakeWindow }[] = [];
  const store = { text: kept };
  const app = { staysWarm: true };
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
    staysWarm: () => app.staysWarm,
  });
  const only = (): FakeWindow => {
    const [first, ...others] = made;

    if (first === undefined || others.length > 0) throw new Error("not one window");

    return first.window;
  };

  return { settings, made, store, app, only };
}

function asked(window: FakeWindow): unknown[] {
  return window.sent
    .filter(([channel]) => channel === SHELL_CHANNELS.onSettingsOpen)
    .map(([, page]) => page);
}

test("a warm window loads hidden, and opening it shows it once its page has drawn", () => {
  const { settings, made, only } = settingsWindow();

  settings.warm();
  settings.warm();
  const window = only();

  expect(made[0]?.start.title).toBe("Settings");
  expect(made[0]?.start.bounds).toEqual({ width: 1000, height: 720 });
  settings.ready(window);
  expect(window.calls).toEqual([]);
  expect(window.sent).toEqual([]);
  expect(settings.parked(window)).toBe(true);

  settings.open("providers");
  expect(window.sent).toEqual([
    [SHELL_CHANNELS.onActiveChange, true],
    [SHELL_CHANNELS.onSettingsOpen, "providers"],
  ]);
  expect(window.calls).toEqual([]);

  settings.ready(window);
  expect(window.calls).toEqual(["show", "focus"]);
  expect(settings.parked(window)).toBe(false);
});

test("opened before it has loaded, it shows once on the last page asked for", () => {
  const { settings, only } = settingsWindow();

  settings.open("general");
  settings.open("usage");
  settings.open();
  const window = only();

  expect(window.sent).toEqual([]);
  settings.ready(window);
  expect(asked(window)).toEqual(["usage"]);
  expect(window.calls).toEqual([]);

  settings.ready(window);
  expect(window.calls).toEqual(["show", "focus"]);
});

test("opening it while it is up brings it to the front, on the page asked for", () => {
  const { settings, only } = settingsWindow();

  settings.open();
  const window = only();

  settings.ready(window);
  settings.ready(window);
  window.calls.length = 0;
  window.visible = false;
  window.minimized = true;
  settings.open("server");
  settings.open();

  expect(window.calls).toEqual(["restore", "show", "focus", "show", "focus"]);
  expect(asked(window)).toEqual([undefined, "server", undefined]);
});

test("closing it hides it with its bounds kept, and the next open shows the same window", () => {
  const { settings, store, only } = settingsWindow();

  settings.open();
  const window = only();

  settings.ready(window);
  settings.ready(window);
  window.bounds = { x: 200, y: 120, width: 900, height: 640 };
  window.calls.length = 0;
  window.close();

  expect(window.destroyed).toBe(false);
  expect(window.calls).toEqual(["hide"]);
  expect(window.sent.at(-1)).toEqual([SHELL_CHANNELS.onSettingsClose]);
  expect(settings.parked(window)).toBe(true);
  expect(JSON.parse(store.text ?? "")).toEqual(window.bounds);

  settings.open("models");
  settings.ready(window);
  expect(only()).toBe(window);
  expect(asked(window)).toEqual([undefined, "models"]);
  expect(window.calls).toEqual(["hide", "show", "focus"]);
});

test("closing it full screen leaves full screen before it hides", () => {
  const { settings, only } = settingsWindow();

  settings.open();
  const window = only();

  settings.ready(window);
  settings.ready(window);
  window.fullscreen = true;
  window.calls.length = 0;
  window.close();
  expect(window.calls).toEqual(["leave-full-screen"]);

  window.leftFullScreen();
  expect(window.calls).toEqual(["leave-full-screen", "hide"]);
  expect(settings.parked(window)).toBe(true);
});

test("as the app quits it closes for good, whether it is up or hidden", () => {
  const { settings, made, app } = settingsWindow();

  app.staysWarm = false;
  settings.open();
  const first = made[0]?.window;

  if (first === undefined) throw new Error("no window");
  settings.ready(first);
  settings.ready(first);
  first.close();
  expect(first.destroyed).toBe(true);
  expect(settings.has(first)).toBe(false);

  app.staysWarm = true;
  settings.warm();
  const second = made[1]?.window;

  second?.close();
  expect(second?.destroyed).toBe(true);
});

test("a hidden window whose display went away opens on one that is there", () => {
  const { settings, only } = settingsWindow();

  settings.warm();
  const window = only();

  settings.ready(window);
  window.bounds = { x: 4000, y: 100, width: 1000, height: 720 };
  settings.open();
  settings.ready(window);

  expect(window.calls).toEqual(["center", "show", "focus"]);
});

test("kept bounds come back only when they parse, fit the minimum and sit on a display", () => {
  const kept = (rect: unknown): string => JSON.stringify(rect);

  expect(keptBounds(undefined, [SCREEN], LEAST)).toBeUndefined();
  expect(keptBounds("{", [SCREEN], LEAST)).toBeUndefined();
  expect(
    keptBounds(kept({ x: 0, y: 0, width: 300, height: 300 }), [SCREEN], LEAST),
  ).toBeUndefined();
  expect(
    keptBounds(kept({ x: 4000, y: 0, width: 1000, height: 720 }), [SCREEN], LEAST),
  ).toBeUndefined();
  expect(keptBounds(kept({ x: 1200, y: 600, width: 1000, height: 720 }), [SCREEN], LEAST)).toEqual({
    x: SCREEN.width - 1000,
    y: SCREEN.height - 720,
    width: 1000,
    height: 720,
  });
});

test("a page asked for after the window's renderer crashed waits for the page that loads again", () => {
  const { settings, only } = settingsWindow();

  settings.open("general");
  const window = only();

  settings.ready(window);
  settings.ready(window);
  settings.lost(window);
  settings.open("updates");
  expect(asked(window)).toEqual(["general"]);

  settings.ready(window);
  expect(asked(window)).toEqual(["general", "updates"]);
});

test("closing it while minimized off every display keeps the bounds it had before", () => {
  const { settings, store, only } = settingsWindow();

  settings.open();
  const window = only();

  settings.ready(window);
  settings.ready(window);
  window.bounds = { x: 200, y: 120, width: 900, height: 640 };
  window.close();
  settings.open();
  settings.ready(window);
  window.minimized = true;
  window.bounds = { x: -32_000, y: -32_000, width: 900, height: 640 };
  window.close();

  expect(JSON.parse(store.text ?? "")).toEqual({ x: 200, y: 120, width: 900, height: 640 });
});
