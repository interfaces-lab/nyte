import { defineConsts } from "@stylexjs/stylex";

import "./tokens.stylex.ts";

export const space = defineConsts({
  px: "1px",
  s0_5: "calc(var(--nyte-space-unit) * 0.5)",
  s1: "var(--nyte-space-unit)",
  s1_5: "calc(var(--nyte-space-unit) * 1.5)",
  s2: "calc(var(--nyte-space-unit) * 2)",
  s2_5: "calc(var(--nyte-space-unit) * 2.5)",
  s3: "calc(var(--nyte-space-unit) * 3)",
  s4: "calc(var(--nyte-space-unit) * 4)",
  s5: "calc(var(--nyte-space-unit) * 5)",
  s6: "calc(var(--nyte-space-unit) * 6)",
  s8: "calc(var(--nyte-space-unit) * 8)",
});

/** The space between children, named by what it separates. */
export const gap = defineConsts({
  text: "var(--nyte-gap-text)",
  icon: "var(--nyte-gap-icon)",
  toolbar: "var(--nyte-gap-toolbar)",
  controls: "var(--nyte-gap-controls)",
  stack: "var(--nyte-gap-stack)",
  section: "var(--nyte-gap-section)",
});

/** The padding inside a box, named by the box, as a block and an inline part. */
export const inset = defineConsts({
  chipBlock: "var(--nyte-inset-chip-block)",
  chipInline: "var(--nyte-inset-chip-inline)",
  rowBlock: "var(--nyte-inset-row-block)",
  rowInline: "var(--nyte-inset-row-inline)",
  boxBlock: "var(--nyte-inset-box-block)",
  boxInline: "var(--nyte-inset-box-inline)",
  cardBlock: "var(--nyte-inset-card-block)",
  cardInline: "var(--nyte-inset-card-inline)",
});

export const glyph = defineConsts({
  "2xs": "var(--nyte-glyph-2xs)",
  xs: "var(--nyte-glyph-xs)",
  sm: "var(--nyte-glyph-sm)",
  md: "var(--nyte-glyph-md)",
  lg: "var(--nyte-glyph-lg)",
});

export const media = defineConsts({
  hover: "@media (hover: hover) and (pointer: fine)",
  forcedColors: "@media (forced-colors: active)",
});

export const target = defineConsts({
  min: "var(--nyte-target-min)",
  gap: "var(--nyte-target-gap)",
});

export const avatar = defineConsts({
  xs: "var(--nyte-avatar-xs)",
  sm: "var(--nyte-avatar-sm)",
  md: "var(--nyte-avatar-md)",
  lg: "var(--nyte-avatar-lg)",
});

export const slider = defineConsts({
  thumb: "var(--nyte-slider-thumb)",
});

export const clipboardPreview = defineConsts({
  maxWidth: "var(--nyte-clipboard-preview-max-width)",
  maxHeight: "var(--nyte-clipboard-preview-max-height)",
});

export const control = defineConsts({
  height2xs: "var(--nyte-control-height-2xs)",
  heightXs: "var(--nyte-control-height-xs)",
  heightSm: "var(--nyte-control-height-sm)",
  heightMd: "var(--nyte-control-height-md)",
  heightLg: "var(--nyte-control-height-lg)",
  heightXl: "var(--nyte-control-height-xl)",
});

export const button = defineConsts({
  paddingInline2xs: "var(--nyte-btn-padding-inline-2xs)",
  radius2xs: "var(--nyte-btn-radius-2xs)",
  gap2xs: "var(--nyte-btn-gap-2xs)",
  paddingInlineXs: "var(--nyte-btn-padding-inline-xs)",
  radiusXs: "var(--nyte-btn-radius-xs)",
  gapXs: "var(--nyte-btn-gap-xs)",
  paddingInlineSm: "var(--nyte-btn-padding-inline-sm)",
  radiusSm: "var(--nyte-btn-radius-sm)",
  gapSm: "var(--nyte-btn-gap-sm)",
  paddingInlineMd: "var(--nyte-btn-padding-inline-md)",
  radiusMd: "var(--nyte-btn-radius-md)",
  gapMd: "var(--nyte-btn-gap-md)",
  paddingInlineLg: "var(--nyte-btn-padding-inline-lg)",
  radiusLg: "var(--nyte-btn-radius-lg)",
  gapLg: "var(--nyte-btn-gap-lg)",
  paddingInlineTight: "var(--nyte-btn-padding-inline-tight)",
  iconInset: "var(--nyte-btn-icon-inset)",
});

export const input = defineConsts({
  paddingStartSm: "var(--nyte-input-padding-start-sm)",
  textareaRadiusSm: "var(--nyte-input-textarea-radius-sm)",
  insetMd: "var(--nyte-input-inset-md)",
  paddingStartMd: "var(--nyte-input-padding-start-md)",
  paddingEndMd: "var(--nyte-input-padding-end-md)",
  textareaMinHeightMd: "var(--nyte-input-textarea-min-height-md)",
  textareaPaddingBlockMd: "var(--nyte-input-textarea-padding-block-md)",
  textareaRadiusMd: "var(--nyte-input-textarea-radius-md)",
  radiusMd: "var(--nyte-input-radius-md)",
  insetLg: "var(--nyte-input-inset-lg)",
  paddingStartLg: "var(--nyte-input-padding-start-lg)",
  paddingEndLg: "var(--nyte-input-padding-end-lg)",
  textareaMinHeightLg: "var(--nyte-input-textarea-min-height-lg)",
  textareaPaddingBlockLg: "var(--nyte-input-textarea-padding-block-lg)",
  radiusLg: "var(--nyte-input-radius-lg)",
  insetXl: "var(--nyte-input-inset-xl)",
  paddingStartXl: "var(--nyte-input-padding-start-xl)",
  paddingEndXl: "var(--nyte-input-padding-end-xl)",
  textareaMinHeightXl: "var(--nyte-input-textarea-min-height-xl)",
  textareaPaddingBlockXl: "var(--nyte-input-textarea-padding-block-xl)",
  radiusXl: "var(--nyte-input-radius-xl)",
});

export const switchControl = defineConsts({
  widthMd: "var(--nyte-switch-width-md)",
  heightMd: "var(--nyte-switch-height-md)",
  paddingMd: "var(--nyte-switch-padding-md)",
  knobMd: "var(--nyte-switch-knob-md)",
});

export const checkbox = defineConsts({
  sizeMd: "var(--nyte-checkbox-size-md)",
  sizeLg: "var(--nyte-checkbox-size-lg)",
  radius: "var(--nyte-checkbox-radius)",
});

export const row = defineConsts({
  heightMd: "var(--nyte-row-height-md)",
  heightLg: "var(--nyte-row-height-lg)",
  paddingInlineMd: "var(--nyte-row-padding-inline-md)",
  paddingInlineLg: "var(--nyte-row-padding-inline-lg)",
  gap: "var(--nyte-row-gap)",
  radius: "var(--nyte-row-radius)",
});

export const table = defineConsts({
  rowHeight: "var(--nyte-table-row-height)",
  wrapWidth: "var(--nyte-table-wrap-width)",
});

export const command = defineConsts({
  barHeight: "var(--nyte-command-bar-height)",
  rowHeight: "var(--nyte-command-row-height)",
});

export const menu = defineConsts({
  metaMinWidth: "var(--nyte-menu-meta-min-width)",
  padding: "var(--nyte-menu-padding)",
  radius: "var(--nyte-menu-radius)",
  itemRadius: "var(--nyte-menu-item-radius)",
  itemGap: "var(--nyte-menu-item-gap)",
  itemPaddingInline: "var(--nyte-menu-item-padding-inline)",
  itemPaddingBlock: "var(--nyte-menu-item-padding-block)",
  width: "var(--nyte-menu-width)",
  modelWidth: "var(--nyte-model-menu-width)",
  parameterWidth: "var(--nyte-parameter-menu-width)",
  maxHeight: "var(--nyte-menu-max-height)",
});

export const toast = defineConsts({
  width: "var(--nyte-toast-width)",
});

export const layer = defineConsts({
  stickyContent: 10,
  workbench: 20,
  page: 22,
  floatingContent: 25,
  chrome: 30,
  sash: 31,
  dialogBackdrop: 50,
  dialog: 51,
  menu: 60,
  submenu: 61,
  tooltip: 72,
  toast: 75,
  commandBackdrop: 80,
  command: 81,
  dragPreview: 1000,
  fullscreenPage: 10_001,
});

export const radius = defineConsts({
  indicator: "var(--nyte-shape-indicator)",
  control: "var(--nyte-shape-control)",
  card: "var(--nyte-shape-card)",
  surface: "var(--nyte-shape-surface)",
  pill: "var(--nyte-shape-pill)",
});
