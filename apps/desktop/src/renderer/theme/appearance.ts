import { createTheme, props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import { focusModality, transparency } from "@nyte-ai/ui/styles/tokens.stylex";

const opaque = createTheme(transparency, { "--nyte-reduce-transparency": "1" });

const quiet = createTheme(focusModality, { "--nyte-focus-ring": "transparent" });

function toggle(styles: StyleXArray<CompiledStyles>, enabled: boolean): void {
  for (const name of (props(styles).className ?? "").split(" ")) {
    if (name !== "") document.documentElement.classList.toggle(name, enabled);
  }
}

export function applyTransparency(reduced: boolean): void {
  toggle(opaque, reduced || document.documentElement.dataset["platform"] !== "darwin");
}

export function applyFocusModality(modality: "keyboard" | "pointer"): void {
  toggle(quiet, modality === "pointer");
}

let reduceTransparencyQuery: MediaQueryList | undefined;

function transparencyQuery(): MediaQueryList | undefined {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return undefined;
  }

  return (reduceTransparencyQuery ??= window.matchMedia(
    "(prefers-reduced-transparency: reduce), (prefers-contrast: more)",
  ));
}

export function systemReducesTransparency(): boolean {
  return transparencyQuery()?.matches === true;
}

export function subscribeSystemTransparency(listener: () => void): () => void {
  const query = transparencyQuery();

  if (query === undefined) return () => undefined;
  query.addEventListener("change", listener);

  return () => query.removeEventListener("change", listener);
}
