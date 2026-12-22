import { create, keyframes } from "@stylexjs/stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";

const pulse = keyframes({
  "0%, 100%": { color: role.contentSecondary },
  "50%": { color: role.contentTertiary },
});

export const activityStyles = create({
  shimmer: {
    color: role.contentSecondary,
    animationName: {
      default: pulse,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    animationDuration: "1.6s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
});
