import { CANVAS_RUNTIME, CANVAS_VARIABLES } from "@nyte-ai/canvas/protocol";
import type { CanvasHostContext, CanvasHostInfo } from "@nyte-ai/canvas/protocol";
import { useSyncExternalStore } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";

export type CanvasTheme = Pick<CanvasHostContext, "theme" | "styles">;

/**
 * NEW GLUE: what a canvas themes itself from. The desktop keeps no appearance store, so this is
 * the window's display mode and the values its CSS variables hold at the moment of reading.
 */
export interface CanvasAppearance {
  /** Whether the window shows in dark mode. */
  readonly dark: boolean;
  /** Reads one CSS custom property, such as `--nyte-font-family-sans`, as the window computes it. */
  readonly variable: (name: string) => string;
}

/**
 * Builds a canvas's theme from the window's appearance: its light or dark mode, and every canvas
 * variable that has a value. Variables that read as empty are left out.
 */
export function canvasTheme(appearance: CanvasAppearance): CanvasTheme {
  return {
    theme: appearance.dark ? "dark" : "light",
    styles: {
      variables: Object.fromEntries(
        CANVAS_VARIABLES.flatMap((name) => {
          const value = appearance.variable(name).trim();

          return value === "" ? [] : [[name, value]];
        }),
      ),
    },
  };
}

function windowTheme(): CanvasTheme {
  const root = document.documentElement;
  const computed = getComputedStyle(root);

  return canvasTheme({
    dark: root.dataset["displayMode"] === "dark",
    variable: (name) => computed.getPropertyValue(name),
  });
}

let shown: { readonly key: string; readonly theme: CanvasTheme } | undefined;

function readTheme(): CanvasTheme {
  const theme = windowTheme();
  const key = JSON.stringify(theme);

  if (shown?.key !== key) shown = { key, theme };

  return shown.theme;
}

function subscribeTheme(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-display-mode"],
  });

  return () => observer.disconnect();
}

/** The theme a canvas draws in, again whenever the window's display mode or variables change. */
export function useCanvasTheme(): CanvasTheme {
  return useSyncExternalStore(subscribeTheme, readTheme);
}

export function currentCanvasTheme(): CanvasTheme {
  return readTheme();
}

export function hostInfo(): CanvasHostInfo {
  return {
    name: getShellBridge().platform === "web" ? "nyte-web" : "nyte-desktop",
    version: String(CANVAS_RUNTIME),
  };
}

export function hostContext(theme: CanvasTheme): CanvasHostContext {
  return {
    ...theme,
    displayMode: "inline",
    platform: getShellBridge().platform === "web" ? "web" : "desktop",
    deviceCapabilities: {
      touch: window.matchMedia("(pointer: coarse)").matches,
      hover: window.matchMedia("(hover: hover)").matches,
    },
  };
}
