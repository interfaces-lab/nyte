import { nativeTheme, screen } from "electron";
import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import { macOSTrafficLightPosition } from "./traffic-lights.ts";

export function macOSWindowChrome(): Partial<BrowserWindowConstructorOptions> {
  const options: Partial<BrowserWindowConstructorOptions> = {
    acceptFirstMouse: true,
    hasShadow: true,
    titleBarOverlay: true,
    titleBarStyle: "hidden",
    trafficLightPosition: macOSTrafficLightPosition(1),
  };

  if (!nativeTheme.shouldUseHighContrastColors) {
    options.vibrancy = "sidebar";
    options.visualEffectState = "followWindow";
  }

  return options;
}

export function windowBackgroundColor(): string {
  if (process.platform !== "darwin" || nativeTheme.shouldUseHighContrastColors) {
    return nativeTheme.shouldUseDarkColors ? "#1b1b1b" : "#ffffff";
  }

  return nativeTheme.shouldUseDarkColors ? "#40000000" : "#00ffffff";
}

/**
 * Keeps `window`'s material in step with the system's theme, and calls `placeButtons` when the
 * displays change, until the window closes, when it stops listening to both.
 */
export function followSystem(window: BrowserWindow, placeButtons: () => void): void {
  const updateBackground = (): void => {
    if (window.isDestroyed()) return;
    window.setBackgroundColor(windowBackgroundColor());

    if (process.platform === "darwin") {
      window.setVibrancy(nativeTheme.shouldUseHighContrastColors ? null : "sidebar");
    }
  };

  screen.on("display-metrics-changed", placeButtons);
  nativeTheme.on("updated", updateBackground);
  window.once("closed", () => {
    nativeTheme.off("updated", updateBackground);
    screen.off("display-metrics-changed", placeButtons);
  });
}
