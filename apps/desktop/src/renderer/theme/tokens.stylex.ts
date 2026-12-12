import { defineVars } from "@stylexjs/stylex";
import "@nyte-ai/ui/styles/tokens.stylex";

export const windowInput = defineVars({ "--nyte-window-zoom": "1" });

export const sidebarMotion = defineVars({
  "--nyte-sidebar-slide-duration": {
    default: "80ms",
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  "--nyte-sidebar-slide-offset": "-100%",
  "--nyte-sidebar-resize-duration": "0s",
  "--nyte-sidebar-resize-delay": "var(--nyte-sidebar-slide-duration)",
  "--nyte-sidebar-resize-easing": "linear",
});

export const layout = defineVars({
  "--nyte-titlebar-height": "40px",
  "--nyte-titlebar-traffic-light-inset": "calc(77px / var(--nyte-window-zoom, 1))",
  "--nyte-shell-card-inset": "8px",
  "--nyte-shell-region-padding-block-start": "6px",
  "--nyte-shell-card-radius": "var(--nyte-btn-radius-lg)",
  "--nyte-tab-min-width": "72px",
  "--nyte-tab-max-width": "280px",
  "--nyte-sidebar-width": "256px",
  "--nyte-sidebar-handle-width": "8px",
  "--nyte-sidebar-row-height": "var(--nyte-row-height-md)",
  "--nyte-sidebar-ask-row-height": { default: "42px", "@media (pointer: coarse)": "52px" },
  "--nyte-sidebar-gutter": "8px",
  "--nyte-sidebar-row-padding-inline": "var(--nyte-row-padding-inline-lg)",
  "--nyte-sidebar-row-gap": "var(--nyte-row-gap)",
  "--nyte-sidebar-section-gap": "8px",
  "--nyte-sidebar-list-gap": "2px",
  "--nyte-sidebar-icon-slot": "20px",
  "--nyte-sidebar-header-inset":
    "calc(var(--nyte-sidebar-row-padding-inline) + (var(--nyte-sidebar-icon-slot) - var(--nyte-glyph-sm)) / 2)",
  "--nyte-sidebar-trailing-width": "44px",
  "--nyte-sidebar-meta-width": "40px",
  "--nyte-conversation-measure": "840px",
  "--nyte-prose-paragraph-gap": "16px",
  "--nyte-conversation-gutter": "16px",
  "--nyte-conversation-turn-gap": "14px",
  "--nyte-conversation-row-gap": "8px",
  "--nyte-conversation-row-min-height": "22px",
  "--nyte-composer-new-chat-radius": "16px",
  "--nyte-composer-expanded-radius": "var(--nyte-composer-new-chat-radius)",
  "--nyte-composer-footer-segment-max-width": "248px",
  "--nyte-tray-radius": {
    default: "calc(var(--nyte-shape-card) - var(--nyte-hairline-width))",
    "@media (prefers-color-scheme: dark)": "var(--nyte-shape-card)",
  },
  "--nyte-tray-gap": "8px",
  "--nyte-tray-padding-inline": "12px",
  "--nyte-tray-row-height": "var(--nyte-row-height-md)",
  "--nyte-tray-row-inset": "6px",
  "--nyte-diff-line-height": "round(up, calc(var(--nyte-font-size-code) * 20 / 12), 1px)",
  "--nyte-diff-preview-max-height": "min(480px, 60vh)",
});
