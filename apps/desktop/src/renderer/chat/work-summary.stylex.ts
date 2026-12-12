import { control, media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, keyframes } from "@stylexjs/stylex";

const workPulse = keyframes({
  "0%, 100%": { color: role.contentSecondary },
  "50%": { color: role.contentTertiary },
});

export const workSummaryStyles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    contain: "layout",
    "--_group-chevron-opacity": {
      default: 0,
      ":hover": { [media.hover]: 1 },
      ":focus-within": 1,
    },
  },
  toggle: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    width: "100%",
    maxWidth: "100%",
    minHeight: control.heightSm,
    minWidth: 0,
    textAlign: "start",
    color: role.contentSecondary,
    userSelect: "none",
    "--_group-chevron-color": {
      default: role.contentQuaternary,
      ":hover": { [media.hover]: role.contentTertiary },
      "[data-panel-open]": role.contentTertiary,
    },
    "--_group-chevron-opacity": { default: null, "[data-panel-open]": 1 },
  },
  chevron: {
    marginInlineStart: space.s1,
    color: "var(--_group-chevron-color, currentcolor)",
    opacity: "var(--_group-chevron-opacity, 1)",
    transitionProperty: "transform, color, opacity",
    transitionDuration: {
      default: `${motion.durationNormal}, ${motion.durationFast}, ${motion.durationFast}`,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  chevronVisible: {
    opacity: 1,
  },
  label: {
    minWidth: 0,
  },
  shimmer: {
    color: role.contentSecondary,
    animationName: {
      default: workPulse,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    animationDuration: "1.6s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
  stepList: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    margin: 0,
    padding: 0,
    paddingBlockStart: space.s1_5,
    listStyle: "none",
  },
  stepRow: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    minHeight: control.heightSm,
    color: role.contentSecondary,
  },
  stepVerb: {
    flexShrink: 0,
    color: role.contentSecondary,
  },
  stepDetail: {
    minWidth: 0,
    color: role.contentTertiary,
  },
  stepOutcome: {
    flexShrink: 0,
    color: role.contentSecondary,
  },
  stepThinking: {
    minWidth: 0,
    color: role.contentTertiary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
});
