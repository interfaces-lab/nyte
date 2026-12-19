import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, when } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import { paneHost } from "./pane-marker.stylex.ts";

const UNFOCUSED = ":not([data-focused])";

const AT_REST = ":not([data-focused]):not(:hover):not(:has(:focus-visible))";

export const paneChromeStyles = create({
  card: {
    borderRadius: shell.cardRadius,
    backgroundColor: role.surfaceMaterial,
  },
  header: {
    "--_pane-title-inset": space.s2,
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
    minWidth: 0,
    height: shell.headerHeight,
    paddingInline: space.s1_5,
  },
  headerTop: { WebkitAppRegion: "drag" },
  /**
   * The title starts 14px in, or past the window's head when the sidebar is hidden. It moves
   * between the two with the sidebar.
   */
  headerLead: {
    "--_pane-title-inset": `clamp(0px, calc(${space.s1_5} + ${space.s2} - ${shell.leadClear}), ${space.s2})`,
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
      [when.ancestor(UNFOCUSED, paneHost)]: { default: 0.7, "@media (prefers-contrast: more)": 1 },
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
