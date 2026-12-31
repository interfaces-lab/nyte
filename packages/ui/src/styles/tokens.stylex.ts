import { createTheme, defineVars } from "@stylexjs/stylex";
import "./theme.stylex.ts";
import "./roles.stylex.ts";

export const displayMode = defineVars({
  "--nyte-popup-material-filter": "blur(12px)",
});

export const pointerCursor = defineVars({
  "--nyte-cursor-interactive": "pointer",
});

export const transparency = defineVars({
  "--nyte-reduce-transparency": "0",
});

export const focusModality = defineVars({
  "--nyte-focus-color": {
    default: "var(--nyte-accent-focus)",
    "@media (forced-colors: active)": "Highlight",
  },
  "--nyte-focus-ring": "var(--nyte-focus-color)",
});

export const elevation = defineVars({
  "--nyte-shadow-sm":
    "0 1px 1px -1px light-dark(#00000014, #00000040), 0 1px 2px light-dark(#0000000a, #00000026)",
  "--nyte-shadow-lg":
    "0 6px 18px light-dark(#00000005, #0000001f), 0 3px 9px light-dark(#0000000a, #0000001f), 0 1px 1px light-dark(#0000000a, #0000001f)",
  "--nyte-shadow-xl":
    "0 0 6px 8px light-dark(#00000009, #0000001f), 0 24px 16px 6px light-dark(#00000005, #0000000f)",
});

export const typography = defineVars({
  "--nyte-ui-font-inter": '"InterVariable", "Inter Variable", system-ui, sans-serif',
  "--nyte-ui-font-system": "system-ui, sans-serif",
  "--nyte-code-font-jetbrains-mono": '"JetBrains Mono Variable", ui-monospace, monospace',
  "--nyte-code-font-system":
    'ui-monospace, Menlo, "DejaVu Sans Mono", "Liberation Mono", Consolas, monospace',
  "--nyte-font-family-sans": "var(--nyte-ui-font-inter)",
  "--nyte-font-family-mono": "var(--nyte-code-font-system)",
  "--nyte-font-feature-settings": "normal",
  "--nyte-font-size-base": "13px",
  "--nyte-font-size-code": "12px",
  "--nyte-font-size-xs": "calc(var(--nyte-font-size-base) * 11 / 13)",
  "--nyte-font-size-sm": "calc(var(--nyte-font-size-base) * 12 / 13)",
  "--nyte-font-size-lg": "calc(var(--nyte-font-size-base) * 15 / 13)",
  "--nyte-font-size-xl": "calc(var(--nyte-font-size-base) * 19 / 13)",
  "--nyte-font-size-2xl": "calc(var(--nyte-font-size-base) * 24 / 13)",
  "--nyte-font-size-3xl": "calc(var(--nyte-font-size-base) * 28 / 13)",
  "--nyte-line-height-xs": "round(up, calc(var(--nyte-font-size-base) * 14 / 13), 1px)",
  "--nyte-line-height-sm": "round(up, calc(var(--nyte-font-size-base) * 16 / 13), 1px)",
  "--nyte-line-height-base": "round(up, calc(var(--nyte-font-size-base) * 18 / 13), 1px)",
  "--nyte-line-height-lg": "round(up, calc(var(--nyte-font-size-base) * 24 / 13), 1px)",
  "--nyte-line-height-xl": "round(up, calc(var(--nyte-font-size-base) * 24 / 13), 1px)",
  "--nyte-line-height-2xl": "round(up, calc(var(--nyte-font-size-base) * 32 / 13), 1px)",
  "--nyte-line-height-3xl": "round(up, calc(var(--nyte-font-size-base) * 34 / 13), 1px)",
  "--nyte-line-height-code": "round(up, calc(var(--nyte-font-size-code) * 18 / 12), 1px)",
  "--nyte-line-height-prose": "round(up, calc(var(--nyte-font-size-base) * 20 / 13), 1px)",
  "--nyte-prose-measure": "65ch",
  "--nyte-letter-spacing-base": "0em",
  "--nyte-letter-spacing-lg": "-0.016em",
  "--nyte-font-weight-regular": "400",
  "--nyte-font-weight-medium": "500",
  "--nyte-font-weight-semibold": "600",
});

export const spacing = defineVars({
  "--nyte-space-unit": "4px",
  "--nyte-gap-text": "calc(var(--nyte-space-unit) * 0.5)",
  "--nyte-gap-icon": "calc(var(--nyte-space-unit) * 1.5)",
  "--nyte-gap-toolbar": "calc(var(--nyte-space-unit) * 0.5)",
  "--nyte-gap-controls": "calc(var(--nyte-space-unit) * 2)",
  "--nyte-gap-stack": "calc(var(--nyte-space-unit) * 1.5)",
  "--nyte-gap-section": "calc(var(--nyte-space-unit) * 4)",
  "--nyte-inset-chip-block": "calc(var(--nyte-space-unit) * 0.5)",
  "--nyte-inset-chip-inline": "calc(var(--nyte-space-unit) * 1.5)",
  "--nyte-inset-row-block": "var(--nyte-space-unit)",
  "--nyte-inset-row-inline": "calc(var(--nyte-space-unit) * 2)",
  "--nyte-inset-box-block": "calc(var(--nyte-space-unit) * 1.5)",
  "--nyte-inset-box-inline": "calc(var(--nyte-space-unit) * 2)",
  "--nyte-inset-card-block": "calc(var(--nyte-space-unit) * 2)",
  "--nyte-inset-card-inline": "calc(var(--nyte-space-unit) * 3)",
});

export const strokeWidth = defineVars({
  "--nyte-hairline-width": "1px",
});

export const motion = defineVars({
  "--nyte-duration-instant": "50ms",
  "--nyte-duration-fast": "100ms",
  "--nyte-duration-normal": "150ms",
  "--nyte-duration-slow": "200ms",
  "--nyte-easing-out": "ease-out",
  "--nyte-easing-out-quint": "cubic-bezier(0.16, 1, 0.3, 1)",
  "--nyte-easing-standard": "cubic-bezier(0.4, 0, 0.2, 1)",
  "--nyte-easing-in-out-strong": "cubic-bezier(0.77, 0, 0.175, 1)",
});

export const controls = defineVars({
  "--nyte-control-height-2xs": { default: "16px", "@media (pointer: coarse)": "28px" },
  "--nyte-control-height-xs": { default: "20px", "@media (pointer: coarse)": "32px" },
  "--nyte-control-height-sm": { default: "24px", "@media (pointer: coarse)": "36px" },
  "--nyte-control-height-md": { default: "28px", "@media (pointer: coarse)": "40px" },
  "--nyte-control-height-lg": { default: "32px", "@media (pointer: coarse)": "44px" },
  "--nyte-control-height-xl": { default: "36px", "@media (pointer: coarse)": "48px" },
});

const roundedShape = {
  "--nyte-btn-padding-inline-2xs": { default: "4px", "@media (pointer: coarse)": "8px" },
  "--nyte-btn-radius-2xs": { default: "4px", "@media (pointer: coarse)": "8px" },
  "--nyte-btn-padding-inline-xs": { default: "6px", "@media (pointer: coarse)": "10px" },
  "--nyte-btn-radius-xs": { default: "4px", "@media (pointer: coarse)": "10px" },
  "--nyte-btn-padding-inline-sm": { default: "8px", "@media (pointer: coarse)": "10px" },
  "--nyte-btn-radius-sm": { default: "6px", "@media (pointer: coarse)": "12px" },
  "--nyte-btn-padding-inline-md": { default: "10px", "@media (pointer: coarse)": "12px" },
  "--nyte-btn-radius-md": { default: "6px", "@media (pointer: coarse)": "12px" },
  "--nyte-btn-padding-inline-lg": { default: "12px", "@media (pointer: coarse)": "14px" },
  "--nyte-btn-radius-lg": { default: "8px", "@media (pointer: coarse)": "14px" },
  "--nyte-btn-icon-inset": "1",
  "--nyte-input-padding-start-sm": "calc(var(--nyte-space-unit) * 0.5 + 4px)",
  "--nyte-input-padding-start-md": "calc(var(--nyte-input-inset-md) + 4px)",
  "--nyte-input-radius-md": { default: "8px", "@media (pointer: coarse)": "12px" },
  "--nyte-input-padding-start-lg": "calc(var(--nyte-input-inset-lg) + 4px)",
  "--nyte-input-radius-lg": { default: "8px", "@media (pointer: coarse)": "14px" },
  "--nyte-input-padding-start-xl": "calc(var(--nyte-input-inset-xl) + 4px)",
  "--nyte-input-radius-xl": { default: "8px", "@media (pointer: coarse)": "16px" },
};

export const controlShape = defineVars(roundedShape);

export const pillControls = createTheme(controlShape, {
  "--nyte-btn-padding-inline-2xs": { default: "6px", "@media (pointer: coarse)": "10px" },
  "--nyte-btn-radius-2xs": "var(--nyte-shape-pill)",
  "--nyte-btn-padding-inline-xs": { default: "8px", "@media (pointer: coarse)": "12px" },
  "--nyte-btn-radius-xs": "var(--nyte-shape-pill)",
  "--nyte-btn-padding-inline-sm": { default: "10px", "@media (pointer: coarse)": "12px" },
  "--nyte-btn-radius-sm": "var(--nyte-shape-pill)",
  "--nyte-btn-padding-inline-md": { default: "12px", "@media (pointer: coarse)": "14px" },
  "--nyte-btn-radius-md": "var(--nyte-shape-pill)",
  "--nyte-btn-padding-inline-lg": { default: "14px", "@media (pointer: coarse)": "16px" },
  "--nyte-btn-radius-lg": "var(--nyte-shape-pill)",
  "--nyte-btn-icon-inset": "0",
  "--nyte-input-padding-start-sm": { default: "10px", "@media (pointer: coarse)": "12px" },
  "--nyte-input-padding-start-md": { default: "12px", "@media (pointer: coarse)": "14px" },
  "--nyte-input-radius-md": "var(--nyte-shape-pill)",
  "--nyte-input-padding-start-lg": { default: "14px", "@media (pointer: coarse)": "16px" },
  "--nyte-input-radius-lg": "var(--nyte-shape-pill)",
  "--nyte-input-padding-start-xl": { default: "14px", "@media (pointer: coarse)": "18px" },
  "--nyte-input-radius-xl": "var(--nyte-shape-pill)",
});

export const components = defineVars({
  "--nyte-btn-gap-2xs": {
    default: "4px",
    "@media (pointer: coarse)": "6px",
  },
  "--nyte-btn-gap-xs": {
    default: "4px",
    "@media (pointer: coarse)": "8px",
  },
  "--nyte-btn-gap-sm": {
    default: "4px",
    "@media (pointer: coarse)": "8px",
  },
  "--nyte-btn-gap-md": {
    default: "6px",
    "@media (pointer: coarse)": "10px",
  },
  "--nyte-btn-gap-lg": {
    default: "6px",
    "@media (pointer: coarse)": "10px",
  },
  "--nyte-btn-padding-inline-tight": "4px",
  "--nyte-input-inset-md": "4px",
  "--nyte-input-padding-end-md": "calc(4px + 2px)",
  "--nyte-input-textarea-min-height-md": "80px",
  "--nyte-input-textarea-padding-block-md": {
    default: "4px",
    "@media (pointer: coarse)": "9px",
  },
  "--nyte-input-inset-lg": "6px",
  "--nyte-input-padding-end-lg": "calc(6px + 2px)",
  "--nyte-input-textarea-min-height-lg": "96px",
  "--nyte-input-textarea-padding-block-lg": {
    default: "6px",
    "@media (pointer: coarse)": "10px",
  },
  "--nyte-input-inset-xl": "8px",
  "--nyte-input-padding-end-xl": "calc(8px + 2px)",
  "--nyte-input-textarea-min-height-xl": "112px",
  "--nyte-input-textarea-padding-block-xl": {
    default: "8px",
    "@media (pointer: coarse)": "12px",
  },
  "--nyte-input-textarea-radius-sm": {
    default: "6px",
    "@media (pointer: coarse)": "12px",
  },
  "--nyte-input-textarea-radius-md": {
    default: "8px",
    "@media (pointer: coarse)": "12px",
  },
  "--nyte-switch-width-md": {
    default: "30px",
    "@media (pointer: coarse)": "48px",
  },
  "--nyte-switch-height-md": {
    default: "18px",
    "@media (pointer: coarse)": "28px",
  },
  "--nyte-switch-padding-md": {
    default: "2px",
    "@media (pointer: coarse)": "3px",
  },
  "--nyte-switch-knob-md": {
    default: "14px",
    "@media (pointer: coarse)": "22px",
  },
  "--nyte-checkbox-size-md": {
    default: "14px",
    "@media (pointer: coarse)": "18px",
  },
  "--nyte-checkbox-size-lg": {
    default: "16px",
    "@media (pointer: coarse)": "20px",
  },
  "--nyte-checkbox-radius": "4px",
  "--nyte-row-height-md": "max(var(--nyte-control-height-md), var(--nyte-target-min))",
  "--nyte-row-height-lg": "max(var(--nyte-control-height-lg), var(--nyte-target-min))",
  "--nyte-row-padding-inline-md": "4px",
  "--nyte-row-padding-inline-lg": "6px",
  "--nyte-row-gap": "6px",
  "--nyte-row-radius": "8px",
  "--nyte-target-min": { default: "24px", "@media (pointer: coarse)": "44px" },
  "--nyte-target-gap": { default: "2px", "@media (pointer: coarse)": "8px" },
  "--nyte-glyph-2xs": "10px",
  "--nyte-glyph-xs": "12px",
  "--nyte-glyph-sm": "14px",
  "--nyte-glyph-md": "16px",
  "--nyte-glyph-lg": "20px",
  "--nyte-avatar-xs": "20px",
  "--nyte-avatar-sm": "24px",
  "--nyte-avatar-md": "28px",
  "--nyte-avatar-lg": "36px",
  "--nyte-slider-thumb": { default: "14px", "@media (pointer: coarse)": "22px" },
  "--nyte-command-bar-height": "48px",
  "--nyte-command-row-height": "max(36px, var(--nyte-target-min))",
  "--nyte-menu-meta-min-width": "32px",
  "--nyte-menu-padding": "6px",
  "--nyte-menu-radius": "14px",
  "--nyte-menu-item-radius": "8px",
  "--nyte-menu-item-gap": "6px",
  "--nyte-menu-item-padding-inline": "4px",
  "--nyte-menu-item-padding-block":
    "calc((var(--nyte-row-height-md) - var(--nyte-line-height-base)) / 2)",
  "--nyte-menu-width": "200px",
  "--nyte-table-row-height": "28px",
  "--nyte-table-wrap-width": "12em",
  "--nyte-model-menu-width": "230px",
  "--nyte-parameter-menu-width": "220px",
  "--nyte-menu-max-height": "min(320px, calc(100vh - 32px))",
  "--nyte-toast-width": "400px",
  "--nyte-clipboard-preview-max-width": "360px",
  "--nyte-clipboard-preview-max-height": "240px",
  "--nyte-shape-indicator": "4px",
  "--nyte-shape-control": "8px",
  "--nyte-shape-card": "12px",
  "--nyte-shape-surface": "16px",
  "--nyte-shape-pill": "9999px",
});
