import { defineConsts } from "@stylexjs/stylex";
import "./tokens.stylex.ts";

const lit = (channels: string, alpha: number) =>
  `rgb(${channels} / calc(${String(alpha)} * (1 - var(--nyte-reduce-transparency)) * var(--nyte-shell-edge-light)))`;

const white = (alpha: number) => lit("255 255 255", alpha);

const black = (alpha: number) => lit("0 0 0", alpha);

const edge = (strength: number) =>
  `inset 0 1px 0 light-dark(${white(0.8 * strength)}, ${white(0.12 * strength)}), inset 0 -1px 0 light-dark(transparent, ${white(0.09 * strength)}), inset 0 7px 6px -7px light-dark(transparent, ${white(0.102 * strength)})`;

export const shell = defineConsts({
  /** A card's first row, its title and actions, level with the traffic lights on a top card. */
  headerHeight: "var(--nyte-shell-header-height)",
  trafficLightInset: "var(--nyte-titlebar-traffic-light-inset)",
  cardInset: "var(--nyte-shell-card-inset)",
  /** How far the top start card's first row starts in, past the window's controls that sit over it. */
  leadClear: "var(--nyte-shell-lead-clear, 0px)",
  regionPaddingBlockStart: "var(--nyte-shell-region-padding-block-start)",
  cardRadius: "var(--nyte-shell-card-radius)",
  /** The light on a card's top and bottom edges. It fades with the glass, so Classic has none. */
  cardEdge: edge(1),
  /** The same light on a pane that isn't focused. */
  cardEdgeRecessed: edge(0.7),
  /** The dark line and shadow around a card, drawn within the gap between cards. */
  cardShadow: `0 0 0 1px light-dark(${black(0.05)}, ${black(0.36)}), 0 2px 5px light-dark(${black(0.07)}, ${black(0.18)})`,
  paneDim: "var(--nyte-shell-pane-dim)",
});

export const tab = defineConsts({
  minWidth: "var(--nyte-tab-min-width)",
  /** Every chat tab is this wide, so the close button stays under the pointer while tabs close. */
  width: "var(--nyte-tab-width)",
});

export const conversation = defineConsts({
  measure: "var(--nyte-conversation-measure)",
  paragraphGap: "var(--nyte-prose-paragraph-gap)",
  gutter: "var(--nyte-conversation-gutter)",
  turnGap: "var(--nyte-conversation-turn-gap)",
  rowGap: "var(--nyte-conversation-row-gap)",
  rowMinHeight: "var(--nyte-conversation-row-min-height)",
  edgeFade: "var(--nyte-conversation-edge-fade)",
  letterSpacing: "-0.018em",
  composerNewChatRadius: "var(--nyte-composer-new-chat-radius)",
  composerExpandedRadius: "var(--nyte-composer-expanded-radius)",
  composerFooterSegmentMaxWidth: "var(--nyte-composer-footer-segment-max-width)",
});

export const imageViewer = defineConsts({
  thumbnailSize: "var(--nyte-image-thumbnail-size)",
  thumbnailCompactSize: "var(--nyte-image-thumbnail-compact-size)",
  width: "var(--nyte-image-viewer-width)",
  dialMinWidth: "var(--nyte-image-viewer-dial-min-width)",
  dialMaxWidth: "var(--nyte-image-viewer-dial-max-width)",
  footerHeight: "var(--nyte-image-viewer-footer-height)",
  compactFooterHeight: "var(--nyte-image-viewer-compact-footer-height)",
});

export const diffView = defineConsts({
  lineHeight: "var(--nyte-diff-line-height)",
  previewMaxHeight: "var(--nyte-diff-preview-max-height)",
});

export const tray = defineConsts({
  radius: "var(--nyte-tray-radius)",
  gap: "var(--nyte-tray-gap)",
  paddingInline: "var(--nyte-tray-padding-inline)",
  headerHeight: "var(--nyte-tray-header-height)",
  rowHeight: "var(--nyte-tray-row-height)",
  rowInset: "var(--nyte-tray-row-inset)",
});

export const sidebar = defineConsts({
  handleWidth: "var(--nyte-sidebar-handle-width)",
  slideOffset: "var(--nyte-sidebar-slide-offset)",
  resizeDuration: "var(--nyte-sidebar-resize-duration)",
  resizeDelay: "var(--nyte-sidebar-resize-delay)",
  resizeEasing: "var(--nyte-sidebar-resize-easing)",
  rowHeight: "var(--nyte-sidebar-row-height)",
  askRowHeight: "var(--nyte-sidebar-ask-row-height)",
  gutter: "var(--nyte-sidebar-gutter)",
  rowPaddingInline: "var(--nyte-sidebar-row-padding-inline)",
  rowGap: "var(--nyte-sidebar-row-gap)",
  sectionGap: "var(--nyte-sidebar-section-gap)",
  listGap: "var(--nyte-sidebar-list-gap)",
  iconSlot: "var(--nyte-sidebar-icon-slot)",
  headerInset: "var(--nyte-sidebar-header-inset)",
  trailingWidth: "var(--nyte-sidebar-trailing-width)",
  metaWidth: "var(--nyte-sidebar-meta-width)",
});

export const settings = defineConsts({
  contentWidth: "var(--nyte-settings-content-width)",
  contentGutter: "var(--nyte-settings-content-gutter)",
  pagePaddingBlock: "var(--nyte-settings-page-padding-block)",
  sectionGap: "var(--nyte-settings-section-gap)",
  cardGap: "var(--nyte-settings-card-gap)",
  rowPadding: "var(--nyte-settings-row-padding)",
  rowMinHeight: "var(--nyte-settings-row-min-height)",
  sectionTitleFont: "var(--nyte-settings-section-title-font-size)",
  sectionTitleLeading: "var(--nyte-settings-section-title-line-height)",
  descriptionFont: "var(--nyte-settings-description-font-size)",
  descriptionLeading: "var(--nyte-settings-description-line-height)",
  rowPaddingInline: "var(--nyte-settings-row-padding-inline)",
  controlMaxWidth: "var(--nyte-settings-control-max-width)",
});
