import { CANVAS_RUNTIME, CANVAS_VARIABLES } from "@nyte-ai/canvas/protocol";
import type { CanvasHostContext, CanvasHostInfo } from "@nyte-ai/canvas/protocol";
import { useSyncExternalStore } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";

export type CanvasTheme = Pick<CanvasHostContext, "theme" | "styles">;

/**
 * NEW GLUE: the desktop keeps no appearance store, so a canvas takes the window's display mode and
 * the values its own variables hold now, where the old app read them from its preferences. The
 * window draws its surfaces untinted, and the shell tints its own once it is given a tint, so the
 * tint's hue and strength stay out.
 */
export interface CanvasAppearance {
  readonly dark: boolean;
  readonly variable: (name: string) => string;
}

const UNTINTED = new Set(["--nyte-custom-hue", "--nyte-custom-chroma-scale"]);

export function canvasTheme(appearance: CanvasAppearance): CanvasTheme {
  return {
    theme: appearance.dark ? "dark" : "light",
    styles: {
      variables: Object.fromEntries(
        CANVAS_VARIABLES.flatMap((name) => {
          if (UNTINTED.has(name)) return [];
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
