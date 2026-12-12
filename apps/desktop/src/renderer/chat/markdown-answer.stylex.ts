import { media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { conversation } from "../theme/schema.stylex.ts";

export const answerStyles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: conversation.rowGap,
    minWidth: 0,
    "--_reply-time-opacity": {
      default: 0,
      ":hover": { [media.hover]: 1 },
      ":focus-within": 1,
    },
  },
  streaming: {
    marginBlockStart: space.s1_5,
  },
  latest: {
    "--_reply-time-opacity": 1,
  },
  worked: {
    display: "inline-flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.s1,
    width: "fit-content",
    maxWidth: "100%",
    minHeight: conversation.rowMinHeight,
    color: role.contentSecondary,
  },
  actions: {
    "--nyte-content-secondary": role.contentTertiary,
    display: "flex",
    alignItems: "center",
    gap: space.s1,
  },
  time: {
    color: role.contentTertiary,
    opacity: "var(--_reply-time-opacity)",
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
});
