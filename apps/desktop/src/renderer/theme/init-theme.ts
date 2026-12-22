import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { setWindowActive } from "../lib/window-active.ts";
import { applyPointerCursors, applyTransparency, withoutTransitions } from "./appearance.ts";
import { appearance, systemAccent } from "./appearance-store.ts";
import type { Appearance } from "./appearance-store.ts";
import { applyGeneratedTheme } from "./apply-theme.ts";
import { installFocusModality } from "./focus-modality.ts";
import { codeFontFamily, localFontFamily, uiFontFamily } from "./fonts.ts";
import { applyVscodeTheme } from "./vscode-theme.ts";

function apply(shown: Appearance): void {
  const root = document.documentElement;
  applyDisplayMode(shown.dark ? "dark" : "light");
  applyPointerCursors(shown.pointerCursors);
  applyTransparency(shown.reduceTransparency);
  root.dataset["nyteCodeBlockWordWrap"] = shown.codeBlockWordWrap ? "true" : "false";
  applyGeneratedTheme(shown.dark ? "dark" : "light", shown.themeInputs);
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

function keepSystemAccent(color: string | null): void {
  if (color !== null && color !== systemAccent.get()) systemAccent.set(color);
}

/**
 * Applies the stored appearance to the window and keeps it applied as settings, the system accent,
 * full screen, zoom and the active window change. Call it once, before the first render.
 */
export function initTheme(): void {
  const shell = getShellBridge();
  const root = document.documentElement;

  root.dataset["platform"] = shell.platform;

  installFocusModality();

  void shell.getAccentColor().then(keepSystemAccent);
  shell.onAccentColorChange(keepSystemAccent);

  apply(appearance.get());
  appearance.subscribe(() => withoutTransitions(() => apply(appearance.get())));

  shell.onFullscreenChange((fullscreen) => root.toggleAttribute("data-fullscreen", fullscreen));
  shell.onActiveChange(setWindowActive);
  shell.onZoomChange((factor) => root.style.setProperty("--nyte-window-zoom", String(factor)));
}
