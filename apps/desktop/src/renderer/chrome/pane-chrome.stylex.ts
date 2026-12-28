import { control, glyph, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role, strokeWidth, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, when } from "@stylexjs/stylex";
import { conversation, shell, sidebar } from "../theme/schema.stylex.ts";
import { paneHost } from "./pane-marker.stylex.ts";

const UNFOCUSED = ":not([data-focused])";

const AT_REST = ":not([data-focused]):not(:hover):not(:has(:focus-visible))";

const OVER_TABS =
  ":not([data-focused]):is(:not(:hover), :has([data-editor-tabs]:hover)):not(:has(:focus-visible))";

const RING = `inset calc(${strokeWidth.hairline} * ${shell.flush}) calc(${strokeWidth.hairline} * ${shell.flush}) 0 calc(${strokeWidth.hairline} * (1 - ${shell.flush})) ${role.strokeQuaternary}`;

const SHOWN = ":is([data-shown], :has(:focus-visible), :has([aria-expanded='true']))";

export const paneChromeStyles = create({
  card: {
    borderRadius: shell.cardRadius,
    backgroundColor: role.surfaceMaterial,
    "--nyte-hairline-elevation": shell.cardShadow,
    "--_card-edge": shell.cardEdge,
    "::after": { boxShadow: `var(--_card-edge), ${RING}` },
  },
  cardRecedes: {
    backgroundColor: {
      default: role.surfaceMaterial,
      [UNFOCUSED]: role.surfaceRecessedMaterial,
    },
    "--_card-edge": { default: shell.cardEdge, [UNFOCUSED]: shell.cardEdgeRecessed },
  },
  header: {
    "--_pane-title-inset": space.s2_5,
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
    minWidth: 0,
    height: shell.headerHeight,
    paddingInlineStart: space.s1_5,
    paddingInlineEnd: `calc(${conversation.gutter} - (${control.heightSm} - ${glyph.sm}) / 2)`,
  },
  headerTop: {
    height: `calc(${shell.headerHeight} + ${shell.topClear})`,
    paddingBlockStart: shell.topClear,
  },
  headerDrags: { WebkitAppRegion: "drag" },
  headerFloats: {
    position: "absolute",
    zIndex: 1,
    insetBlockStart: 0,
    insetInline: 0,
    opacity: { default: 0, [SHOWN]: 1 },
    pointerEvents: { default: "none", [SHOWN]: "auto" },
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  titlePill: { height: control.heightMd, paddingInline: space.s2_5, borderRadius: radius.pill },
  actionsPill: { padding: space.s0_5, borderRadius: radius.pill, opacity: 1 },
  headerLead: {
    "--_pane-title-inset": `clamp(0px, calc(${space.s1_5} + ${space.s2_5} - ${shell.leadClear}), ${space.s2_5})`,
    paddingInlineStart: `max(${space.s1_5}, ${shell.leadClear})`,
    transitionProperty: "padding-inline-start",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  title: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    flex: "0 1 auto",
    minWidth: 0,
    marginInlineStart: "var(--_pane-title-inset)",
    transitionProperty: "margin-inline-start",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
    fontWeight: type.weightRegular,
    color: {
      default: role.contentPrimary,
      [when.ancestor(UNFOCUSED, paneHost)]: role.contentSecondary,
    },
    cursor: "default",
    userSelect: "none",
    WebkitAppRegion: "no-drag",
  },
  label: { flex: "0 1 auto", minWidth: 40 },
  detail: { flex: "0 1000 auto", minWidth: 0, color: role.contentTertiary },
  actions: {
    "--nyte-content-secondary": {
      default: null,
      [when.ancestor(UNFOCUSED, paneHost)]: role.contentTertiary,
    },
    display: "inline-flex",
    alignItems: "center",
    gap: space.s0_5,
    flexShrink: 0,
    marginInlineStart: "auto",
    opacity: { default: 1, [when.ancestor(AT_REST, paneHost)]: 0 },
    WebkitAppRegion: "no-drag",
  },
  actionsOverTitle: {
    position: { default: "static", [when.ancestor(UNFOCUSED, paneHost)]: "absolute" },
    insetInlineEnd: `calc(${conversation.gutter} - (${control.heightSm} - ${glyph.sm}) / 2)`,
    borderRadius: radius.control,
    backgroundColor: { default: null, [when.ancestor(UNFOCUSED, paneHost)]: role.bgBase },
    opacity: { default: 1, [when.ancestor(OVER_TABS, paneHost)]: 0 },
    pointerEvents: { default: null, [when.ancestor(OVER_TABS, paneHost)]: "none" },
  },
  body: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  bodyDims: {
    opacity: {
      default: 1,
      [when.ancestor(UNFOCUSED, paneHost)]: {
        default: shell.paneDim,
        "@media (prefers-contrast: more)": 1,
      },
    },
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  drop: {
    margin: space.s1,
    borderRadius: radius.control,
    backgroundColor: role.fillSecondary,
    boxShadow: `inset 0 0 0 1px ${role.strokeAccent}`,
    transitionProperty: "inset-inline-start, inset-block-start, inline-size, block-size",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  dropCard: { margin: 0, borderRadius: shell.cardRadius },
});
