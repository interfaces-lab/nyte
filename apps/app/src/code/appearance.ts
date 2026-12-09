import { applyDisplayMode, applyTint } from "@nyte-ai/ui/appearance";
import { useSyncExternalStore } from "react";
import { applyTransparency } from "../theme/appearance.ts";
import { codeFontFamily } from "../theme/fonts.ts";
import type { CodeSettings } from "./settings/device.ts";

const systemDark = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: dark)");

const opaque = (): MediaQueryList =>
  window.matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more)");

/** The window's display mode: the device theme, or the system's when it follows the system. */
export function displayMode(settings: CodeSettings): "dark" | "light" {
  const theme = settings.theme.get();

  if (theme === "system") return systemDark().matches ? "dark" : "light";

  return theme;
}

function subscribeDark(settings: CodeSettings, listener: () => void): () => void {
  const query = systemDark();
  const stop = settings.theme.subscribe(listener);

  query.addEventListener("change", listener);

  return () => {
    stop();
    query.removeEventListener("change", listener);
  };
}

export function useDisplayMode(settings: CodeSettings): "dark" | "light" {
  return useSyncExternalStore(
    (listener) => subscribeDark(settings, listener),
    () => displayMode(settings),
  );
}

/** Keeps the page's colours and code font on the device settings and the system's, for the window's life. */
export function applyCodeAppearance(settings: CodeSettings): void {
  const root = document.documentElement;
  const transparency = opaque();

  const apply = (): void => {
    applyDisplayMode(displayMode(settings));
    applyTransparency(transparency.matches);
    root.style.setProperty("--nyte-font-family-mono", codeFontFamily(settings.codeFont.get()));
    root.style.setProperty("--nyte-font-size-code", `${String(settings.codeFontSize.get())}px`);
  };

  applyTint();
  root.style.setProperty("--nyte-custom-hue", "250");
  root.style.setProperty("--nyte-custom-chroma-scale", "0");
  apply();
  subscribeDark(settings, apply);
  settings.codeFont.subscribe(apply);
  settings.codeFontSize.subscribe(apply);
  transparency.addEventListener("change", apply);
}
