import { applyDisplayMode, applyTint } from "@nyte-ai/ui/appearance";
import { getShellBridge } from "../lib/shell-bridge.ts";
import {
  applyTransparency,
  subscribeSystemTransparency,
  systemReducesTransparency,
} from "../theme/appearance.ts";
import { installFocusModality } from "../theme/focus-modality.ts";

export function initTheme(): () => void {
  const shell = getShellBridge();
  let disposed = false;

  document.documentElement.dataset["platform"] = shell.platform;
  applyTint();
  applyTransparency(systemReducesTransparency());

  const stopFocus = installFocusModality();
  const stopTransparency = subscribeSystemTransparency(() => {
    if (!disposed) applyTransparency(systemReducesTransparency());
  });

  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : undefined;

  applyDisplayMode(media?.matches === true ? "dark" : "light");

  void shell
    .getTheme()
    .then(({ resolved }) => {
      if (!disposed) applyDisplayMode(resolved);
    })
    .catch(() => undefined);

  const unsubscribeTheme = shell.onThemeChange((resolved) => {
    if (!disposed) applyDisplayMode(resolved);
  });

  const unsubscribeFullscreen =
    typeof shell.onFullscreenChange === "function"
      ? shell.onFullscreenChange((fullscreen) => {
          if (!disposed) {
            document.documentElement.toggleAttribute("data-fullscreen", fullscreen);
          }
        })
      : () => undefined;

  const unsubscribeZoom =
    typeof shell.onZoomChange === "function"
      ? shell.onZoomChange((factor) => {
          if (!disposed && Number.isFinite(factor) && factor > 0) {
            document.documentElement.style.setProperty("--nyte-window-zoom", String(factor));
          }
        })
      : () => undefined;

  return () => {
    disposed = true;
    stopFocus();
    stopTransparency();
    unsubscribeTheme();
    unsubscribeFullscreen();
    unsubscribeZoom();
  };
}
