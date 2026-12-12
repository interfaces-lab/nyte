import { applyDisplayMode, applyTint } from "@nyte-ai/ui/appearance";
import { setSyntaxThemes } from "@nyte-ai/ui/worker-pool";
import type { SyntaxTheme } from "@nyte-ai/ui/worker-pool";
import { useSyncExternalStore } from "react";
import { applyTransparency } from "../theme/appearance.ts";
import { codeFontFamily } from "../theme/fonts.ts";
import { applyVscodeTheme, findTheme } from "../theme/vscode-theme.ts";
import type { ColorScheme, VscodeTheme } from "../theme/vscode-theme.ts";
import type { DeviceSettings } from "./settings/device.ts";

const systemDark = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: dark)");

const opaque = (): MediaQueryList =>
  window.matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more)");

export function displayMode(settings: DeviceSettings): "dark" | "light" {
  const theme = settings.theme.get();

  if (theme === "system") return systemDark().matches ? "dark" : "light";

  return theme;
}

function subscribeDark(settings: DeviceSettings, listener: () => void): () => void {
  const query = systemDark();
  const stop = settings.theme.subscribe(listener);

  query.addEventListener("change", listener);

  return () => {
    stop();
    query.removeEventListener("change", listener);
  };
}

export function useDisplayMode(settings: DeviceSettings): "dark" | "light" {
  return useSyncExternalStore(
    (listener) => subscribeDark(settings, listener),
    () => displayMode(settings),
  );
}

export function applyAppearance(settings: DeviceSettings): void {
  const root = document.documentElement;
  const transparency = opaque();

  const picked = (scheme: ColorScheme): VscodeTheme | null =>
    findTheme(scheme, settings.themes.get(), settings.importedThemes.get());

  const apply = (): void => {
    const mode = displayMode(settings);

    applyDisplayMode(mode);
    applyVscodeTheme(picked(mode));
    setSyntaxThemes({ light: syntaxTheme(picked("light")), dark: syntaxTheme(picked("dark")) });
    applyTransparency(transparency.matches);
    root.style.setProperty("--nyte-font-family-mono", codeFontFamily(settings.codeFont.get()));
    root.style.setProperty("--nyte-font-size-code", `${String(settings.codeFontSize.get())}px`);
  };

  applyTint();
  root.style.setProperty("--nyte-custom-hue", "250");
  root.style.setProperty("--nyte-custom-chroma-scale", "0");
  apply();
  subscribeDark(settings, apply);
  settings.themes.subscribe(apply);
  settings.importedThemes.subscribe(apply);
  settings.codeFont.subscribe(apply);
  settings.codeFontSize.subscribe(apply);
  transparency.addEventListener("change", apply);
}

function syntaxTheme(theme: VscodeTheme | null): SyntaxTheme | null {
  if (theme === null) return null;

  if (theme.syntax !== undefined) return { kind: "bundled", name: theme.syntax };

  if (theme.tokenColors === undefined) return null;

  return {
    kind: "textmate",
    theme: {
      name: theme.name,
      type: theme.scheme,
      colors: theme.colors,
      tokenColors: theme.tokenColors,
    },
  };
}
