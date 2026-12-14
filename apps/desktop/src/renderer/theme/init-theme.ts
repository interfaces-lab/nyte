import { applyDisplayMode, applyTint } from "@nyte-ai/ui/appearance";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { applyPointerCursors, applyTransparency, withoutTransitions } from "./appearance.ts";
import { appearance } from "./appearance-store.ts";
import type { Appearance } from "./appearance-store.ts";
import { installFocusModality } from "./focus-modality.ts";
import { codeFontFamily, localFontFamily, uiFontFamily } from "./fonts.ts";
import { applyVscodeTheme } from "./vscode-theme.ts";

function apply(shown: Appearance): void {
  const root = document.documentElement;
  applyDisplayMode(shown.dark ? "dark" : "light");
  applyPointerCursors(shown.pointerCursors);
  applyTransparency(shown.reduceTransparency);
  root.dataset["nyteCodeBlockWordWrap"] = shown.codeBlockWordWrap ? "true" : "false";
  applyTint();
  root.style.setProperty("--nyte-custom-hue", String(shown.tintHue));
  root.style.setProperty("--nyte-custom-chroma-scale", String(shown.tintIntensity / 100));
  applyVscodeTheme(shown.vscodeTheme);
  void getShellBridge().setTheme(shown.theme);
  root.style.setProperty("--nyte-font-family-sans", uiFontFamily(shown.uiFont));
  root.style.setProperty("--nyte-font-family-mono", codeFontFamily(shown.codeFont));
  root.style.setProperty(
    "--nyte-letter-spacing-lg",
    localFontFamily(shown.uiFont) === undefined ? "" : "0em",
  );
  root.style.setProperty("--nyte-font-size-base", `${String(shown.uiFontSize)}px`);
  root.style.setProperty("--nyte-font-size-code", `${String(shown.codeFontSize)}px`);
  root.style.setProperty("--nyte-font-smoothing", shown.antialiased ? "antialiased" : "auto");
  root.style.setProperty("--nyte-moz-font-smoothing", shown.antialiased ? "grayscale" : "auto");
  root.style.setProperty("--nyte-conversation-measure", `${String(shown.chatWidth)}px`);
}

export function initTheme(): void {
  const shell = getShellBridge();
  const root = document.documentElement;

  root.dataset["platform"] = shell.platform;

  installFocusModality();

  apply(appearance.get());
  appearance.subscribe(() => withoutTransitions(() => apply(appearance.get())));

  shell.onFullscreenChange((fullscreen) => root.toggleAttribute("data-fullscreen", fullscreen));
  shell.onZoomChange((factor) => root.style.setProperty("--nyte-window-zoom", String(factor)));
}
