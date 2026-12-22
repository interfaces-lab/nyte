import { defineConsts } from "@stylexjs/stylex";

/**
 * The old app's `workbench` constants from `theme/schema.stylex.ts`. The new desktop's theme
 * doesn't define the `--nyte-workbench-*` variables, so each carries the old token's value as its
 * fallback.
 */
export const workbench = defineConsts({
  widthMin: 360,
  centerWidthMin: 360,
  editorWidthMin: 480,
  widthDefault: 588,
  railWidth: "var(--nyte-workbench-rail-width, 214px)",
  launcherWidth: "var(--nyte-workbench-launcher-width, 168px)",
  tabWidthMax: 160,
  railGap: "var(--nyte-workbench-rail-gap, 16px)",
  rowGap: "var(--nyte-workbench-row-gap, var(--nyte-row-gap))",
  rowPaddingInline: "var(--nyte-workbench-row-padding-inline, 6px)",
  headingInset: "var(--nyte-workbench-heading-inset, 6px)",
  headingHeight: "var(--nyte-workbench-heading-height, 24px)",
  panelWidth: "var(--nyte-workbench-panel-width, 300px)",
  headerHeight: "var(--nyte-workbench-header-height, 40px)",
  headerPaddingBlock: "var(--nyte-workbench-header-padding-block, 0px)",
  iconRailWidth: "var(--nyte-workbench-icon-rail-width, 40px)",
  sashWidth: "var(--nyte-workbench-sash-width, 4px)",
  fileListWidth: "var(--nyte-workbench-file-list-width, 200px)",
});
