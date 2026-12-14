import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, keyframes } from "@stylexjs/stylex";
import { conversation } from "../theme/schema.stylex.ts";

const workPulse = keyframes({
  "0%, 100%": { color: role.contentSecondary },
  "50%": { color: role.contentTertiary },
});

export const transcriptStyles = create({
  frame: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  viewport: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    overflowX: "hidden",
    overflowY: "auto",
    overflowAnchor: "none",
    scrollPaddingBlockEnd: "calc(var(--_dock-height, 0px) + var(--_dock-fade, 0px))",
    outlineStyle: "none",
    containerType: "size",
    "--_top-fade": { default: "0px", "[data-top-fade='true']": conversation.edgeFade },
    maskImage:
      "linear-gradient(to bottom, transparent, black var(--_top-fade), black calc(100% - var(--_dock-height, 0px) - var(--_dock-fade, 0px)), transparent calc(100% - var(--_dock-height, 0px)))",
  },
  docked: (height: number) => ({
    "--_dock-height": `${height}px`,
    "--_dock-fade": conversation.edgeFade,
  }),
  column: {
    boxSizing: "border-box",
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 0,
    width: `min(${conversation.measure}, 100%)`,
    marginInline: "auto",
    paddingInline: conversation.gutter,
    paddingBlockStart: space.s4,
    letterSpacing: conversation.letterSpacing,
    paddingBlockEnd:
      "calc(round(down, min(114px, (100cqb - var(--_dock-height, 0px)) * 0.17), 2px) + var(--_dock-height, 0px))",
  },
  turn: {
    display: "flex",
    flexDirection: "column",
    gap: conversation.rowGap,
    minWidth: 0,
    paddingTop: { default: conversation.turnGap, ":first-child": 0 },
  },
  joinedTurn: { paddingTop: conversation.rowGap },
  row: {
    display: { default: "flex", ":empty": "none" },
    flexDirection: "column",
    minWidth: 0,
  },
  tailRow: { paddingTop: conversation.turnGap },
  scrollButton: {
    position: "absolute",
    insetBlockEnd: `calc(100% + ${space.s2})`,
    left: "50%",
    translate: "-50% 0",
    opacity: { default: 0, "[data-scroll-shown='true']": 1 },
    visibility: { default: "hidden", "[data-scroll-shown='true']": "visible" },
    pointerEvents: { default: "none", "[data-scroll-shown='true']": "auto" },
    transitionProperty: "opacity, visibility",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  statusMarker: {
    boxSizing: "border-box",
    width: "100%",
    minHeight: conversation.rowMinHeight,
    paddingBlock: space.s0_5,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  retryingMarker: {
    display: "flex",
    alignItems: "center",
    minWidth: 0,
    minHeight: conversation.rowMinHeight,
    paddingBlock: space.s0_5,
    gap: space.s2,
    color: role.contentSecondary,
  },
  shimmerText: {
    minWidth: 0,
    color: role.contentSecondary,
    animationName: {
      default: workPulse,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    animationDuration: "1.6s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
  emptyState: {
    paddingBlock: space.s8,
    textAlign: "center",
    color: role.contentTertiary,
  },
  loadingState: {
    paddingBlock: space.s4,
    color: role.contentTertiary,
  },
});

export const dividerStyles = create({
  root: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingBlock: space.s1,
    color: role.contentPrimary,
  },
  rule: {
    flex: 1,
    height: space.px,
    backgroundColor: role.strokeQuaternary,
  },
  label: { fontWeight: type.weightMedium },
});
