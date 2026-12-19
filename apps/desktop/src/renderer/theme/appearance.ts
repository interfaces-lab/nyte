import { createTheme, props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import { focusModality, pointerCursor, transparency } from "@nyte-ai/ui/styles/tokens.stylex";

const arrow = createTheme(pointerCursor, { "--nyte-cursor-interactive": "default" });

const opaque = createTheme(transparency, { "--nyte-reduce-transparency": "1" });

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
 * Turns the window's translucent surfaces opaque when `reduced` is true. They are always opaque off
 * macOS, where the window has no vibrancy behind it.
 */
export function applyTransparency(reduced: boolean): void {
  toggle(opaque, reduced || document.documentElement.dataset["platform"] !== "darwin");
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
