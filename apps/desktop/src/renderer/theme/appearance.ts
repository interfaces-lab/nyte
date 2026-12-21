import { createTheme, props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import { focusModality, pointerCursor } from "@nyte-ai/ui/styles/tokens.stylex";

const arrow = createTheme(pointerCursor, { "--nyte-cursor-interactive": "default" });

const quiet = createTheme(focusModality, { "--nyte-focus-ring": "transparent" });

function toggle(styles: StyleXArray<CompiledStyles>, enabled: boolean): void {
  for (const name of (props(styles).className ?? "").split(" ")) {
    if (name !== "") document.documentElement.classList.toggle(name, enabled);
  }
}

export function withoutTransitions(change: () => void): void {
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none !important}";
  document.head.append(style);
  change();
  getComputedStyle(document.body).getPropertyValue("transition-duration");
  requestAnimationFrame(() => style.remove());
}

export function applyPointerCursors(enabled: boolean): void {
  toggle(arrow, !enabled);
}

/**
 * Sets how opaque the window's translucent surfaces are, from 0 for the most glass to 1 for fully
 * opaque. They are always opaque off macOS, where the window has no vibrancy behind it.
 */
export function applyTransparency(opacity: number): void {
  const root = document.documentElement;

  root.style.setProperty(
    "--nyte-reduce-transparency",
    root.dataset["platform"] === "darwin" ? String(opacity) : "1",
  );
}

export function applyFocusModality(modality: "keyboard" | "pointer"): void {
  toggle(quiet, modality === "pointer");
}

let reduceTransparencyQuery: MediaQueryList | undefined;

function transparencyQuery(): MediaQueryList {
  return (reduceTransparencyQuery ??= window.matchMedia(
    "(prefers-reduced-transparency: reduce), (prefers-contrast: more)",
  ));
}

export function systemReducesTransparency(): boolean {
  return transparencyQuery().matches;
}

export function subscribeSystemTransparency(listener: () => void): () => void {
  transparencyQuery().addEventListener("change", listener);

  return () => transparencyQuery().removeEventListener("change", listener);
}
