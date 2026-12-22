import { readFileSync } from "node:fs";
import { app, autoUpdater, BrowserWindow, screen } from "electron";
import { startSettingsWindow } from "./settings-window.ts";
import type { SettingsWindow, SettingsWindowStart } from "./settings-window.ts";
import { writeAtomically } from "./write-atomically.ts";

const WARM_AFTER_MS = 500;

export interface WarmSettings extends SettingsWindow<BrowserWindow> {
  warmSoon(): void;
  /** Every window but the hidden Settings window. */
  openWindows(): BrowserWindow[];
}

export function warmSettings(options: {
  readonly boundsPath: string;
  readonly create: (start: SettingsWindowStart) => BrowserWindow;
}): WarmSettings {
  let quitting = false;

  const openWindows = (): BrowserWindow[] =>
    BrowserWindow.getAllWindows().filter((window) => !settings.parked(window));

  const settings = startSettingsWindow<BrowserWindow>({
    create: options.create,
    kept: () => {
      try {
        return readFileSync(options.boundsPath, "utf8");
      } catch {
        return undefined;
      }
    },
    keep: (text) => {
      void writeAtomically(options.boundsPath, text).catch(() => undefined);
    },
    workAreas: () => screen.getAllDisplays().map((display) => display.workArea),
    staysWarm: () => !quitting && (process.platform === "darwin" || openWindows().length > 1),
  });

  app.on("before-quit", (event) => {
    quitting = !event.defaultPrevented;
  });
  // WARNING: an update closes every window before `before-quit`, and waits for each one to go.
  autoUpdater.on("before-quit-for-update", () => {
    quitting = true;
  });

  if (process.platform !== "darwin") {
    app.on("browser-window-created", (_event, window) => {
      window.once("closed", () => {
        if (openWindows().length > 0) return;
        for (const hidden of BrowserWindow.getAllWindows()) hidden.close();
      });
    });
  }

  return {
    ...settings,
    openWindows,
    warmSoon() {
      setTimeout(() => {
        if (!quitting) settings.warm();
      }, WARM_AFTER_MS);
    },
  };
}
