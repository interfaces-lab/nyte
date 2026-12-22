import { create, keyframes } from "@stylexjs/stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";

// WARNING: animate opacity, not color, which costs the main thread a style pass and a paint every frame.
const pulse = keyframes({
  "0%, 100%": { opacity: 1 },
  "50%": { opacity: 0.8 },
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
