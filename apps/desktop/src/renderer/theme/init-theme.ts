import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { applyTransparency } from "./appearance.ts";
import { installFocusModality } from "./focus-modality.ts";

export function initTheme(): void {
  const shell = getShellBridge();
  const root = document.documentElement;

  root.dataset["platform"] = shell.platform;

  const reducedTransparency = window.matchMedia(
    "(prefers-reduced-transparency: reduce), (prefers-contrast: more)",
  );
  applyTransparency(reducedTransparency.matches);
  reducedTransparency.addEventListener("change", () =>
    applyTransparency(reducedTransparency.matches),
  );

  installFocusModality();

  applyDisplayMode(window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  void shell
    .getTheme()
    .then(({ resolved }) => applyDisplayMode(resolved))
    .catch(() => undefined);
  shell.onThemeChange(applyDisplayMode);
  shell.onFullscreenChange((fullscreen) => root.toggleAttribute("data-fullscreen", fullscreen));
  shell.onZoomChange((factor) => root.style.setProperty("--nyte-window-zoom", String(factor)));
}
