import { defineVars } from "@stylexjs/stylex";
import "@nyte-ai/ui/styles/tokens.stylex";

export const windowInput = defineVars({ "--nyte-window-zoom": "1" });

export const sidebarMotion = defineVars({
  "--nyte-sidebar-slide-duration": {
    default: "80ms",
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  "--nyte-sidebar-slide-offset": "-100%",
  /**
   * How long the sidebar takes to open and close. The card's edge and its first row's inset move
   * together on a critically damped spring (stiffness 1000, damping 2√1000, mass 1), sampled into
   * the `linear()` easing below. It is 99.8% of the way there at 275ms and never overshoots.
   */
  "--nyte-sidebar-resize-duration": {
    default: "400ms",
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  "--nyte-sidebar-resize-delay": "0s",
  "--nyte-sidebar-resize-easing":
    "linear(0, 0.0271 2%, 0.092 4%, 0.2222 7%, 0.3607 10%, 0.5284 14%, 0.6638 18%, 0.7869 23%, 0.8685 28%, 0.9281 34%, 0.9615 40%, 0.9837 48%, 0.9932 56%, 0.9978 66%, 0.9994 78%, 0.9999 90%, 1)",
});

export const settingsDensity = defineVars({
  "--nyte-settings-row-padding": "8px 16px",
  "--nyte-settings-section-title-font-size": "var(--nyte-font-size-base)",
  "--nyte-settings-section-title-line-height": "var(--nyte-line-height-base)",
  "--nyte-settings-description-font-size": "var(--nyte-font-size-sm)",
  "--nyte-settings-description-line-height": "var(--nyte-line-height-sm)",
});

export const layout = defineVars({
  "--nyte-shell-header-height": "34px",
  /**
   * Where the window's title row starts, 15px past the traffic lights. `macOSTrafficLightPosition`
   * places the lights so they end 78px in.
   */
  "--nyte-titlebar-traffic-light-inset": "calc(93px / var(--nyte-window-zoom, 1))",
  "--nyte-shell-card-inset": "8px",
  "--nyte-shell-lead-clear": "0px",
  "--nyte-shell-region-padding-block-start": "6px",
  /** With the 8px inset, a card at a window corner stays inside the window's own 16px curve. */
  "--nyte-shell-card-radius": { default: "10px", "@media (pointer: coarse)": "14px" },
  /** How strongly the cards' lit edges and shadows show, on top of the window's transparency. */
  "--nyte-shell-edge-light": "1",
  /** What an unfocused pane's content dims to. Dark ink on white loses contrast sooner. */
  "--nyte-shell-pane-dim": { default: "0.92", "@media (prefers-color-scheme: dark)": "0.8" },
  "--nyte-tab-min-width": "72px",
  "--nyte-tab-width": "200px",
  "--nyte-sidebar-width": "240px",
  "--nyte-sidebar-handle-width": "8px",
  "--nyte-sidebar-row-height": "max(30px, var(--nyte-row-height-md))",
  "--nyte-sidebar-ask-row-height": { default: "42px", "@media (pointer: coarse)": "52px" },
  "--nyte-sidebar-gutter": "10px",
  "--nyte-sidebar-row-padding-inline": "var(--nyte-row-padding-inline-lg)",
  "--nyte-sidebar-row-gap": "var(--nyte-row-gap)",
  "--nyte-sidebar-section-gap": "8px",
  "--nyte-sidebar-list-gap": "2px",
  "--nyte-sidebar-icon-slot": "20px",
  "--nyte-sidebar-header-inset":
    "calc(var(--nyte-sidebar-row-padding-inline) + (var(--nyte-sidebar-icon-slot) - var(--nyte-glyph-sm)) / 2)",
  "--nyte-sidebar-trailing-width": "44px",
  "--nyte-sidebar-meta-width": "40px",
  "--nyte-settings-content-width": "680px",
  "--nyte-settings-content-gutter": "24px",
  "--nyte-settings-page-padding-block": "48px 64px",
  "--nyte-settings-section-gap": "24px",
  "--nyte-settings-card-gap": "8px",
  "--nyte-settings-row-min-height": "calc(var(--nyte-control-height-md) + 16px)",
  "--nyte-settings-row-padding-inline": "16px",
  "--nyte-settings-control-max-width": "160px",
  "--nyte-conversation-measure": "840px",
  "--nyte-prose-paragraph-gap": "16px",
  "--nyte-conversation-gutter": "16px",
  "--nyte-conversation-turn-gap": "14px",
  "--nyte-conversation-row-gap": "8px",
  "--nyte-conversation-row-min-height": "22px",
  "--nyte-conversation-edge-fade": "32px",
  "--nyte-composer-new-chat-radius": "16px",
  "--nyte-composer-expanded-radius": "var(--nyte-composer-new-chat-radius)",
  "--nyte-composer-footer-segment-max-width": "248px",
  "--nyte-tray-radius": {
    default: "calc(var(--nyte-shape-card) - var(--nyte-hairline-width))",
    "@media (prefers-color-scheme: dark)": "var(--nyte-shape-card)",
  },
  "--nyte-tray-gap": "8px",
  "--nyte-tray-padding-inline": "12px",
  "--nyte-tray-header-height": "36px",
  "--nyte-tray-row-height": "var(--nyte-row-height-md)",
  "--nyte-tray-row-inset": "6px",
  "--nyte-diff-line-height": "round(up, calc(var(--nyte-font-size-code) * 20 / 12), 1px)",
  "--nyte-diff-preview-max-height": "min(480px, 60vh)",
  "--nyte-image-thumbnail-size": "80px",
  "--nyte-image-thumbnail-compact-size": "64px",
  "--nyte-image-viewer-width": "960px",
  "--nyte-image-viewer-dial-min-width": "96px",
  "--nyte-image-viewer-dial-max-width": "360px",
  "--nyte-image-viewer-footer-height":
    "calc(var(--nyte-control-height-lg) + var(--nyte-space-unit) * 2)",
  "--nyte-image-viewer-compact-footer-height":
    "calc(var(--nyte-control-height-lg) * 2 + var(--nyte-space-unit) * 8)",
});
