import { useSyncExternalStore } from "react";
import { initTheme } from "../theme/init-theme.ts";
import { findTheme } from "../theme/vscode-theme.ts";
import type { ColorScheme, VscodeTheme } from "../theme/vscode-theme.ts";
import type { DeviceSettings } from "./settings/device.ts";
import { setSyntaxThemes } from "../editing/syntax-themes.ts";
import type { SyntaxTheme } from "../editing/syntax-themes.ts";

const systemDark = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: dark)");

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

/** Shows the desktop's appearance in this window, and colors code with the picked themes' syntax. */
export function applyAppearance(settings: DeviceSettings): void {
  const picked = (scheme: ColorScheme): VscodeTheme | null =>
    findTheme(scheme, settings.themes.get(), settings.importedThemes.get());

  const apply = (): void => {
    setSyntaxThemes({ light: syntaxTheme(picked("light")), dark: syntaxTheme(picked("dark")) });
  };

  initTheme();
  apply();
  settings.themes.subscribe(apply);
  settings.importedThemes.subscribe(apply);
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
