import { create, keyframes, props } from "@stylexjs/stylex";
import type { CSSProperties, ReactElement } from "react";

import { glyph } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";

const turn = keyframes({ from: { rotate: "0deg" }, to: { rotate: "360deg" } });

const styles = create({
  root: {
    display: "block",
    flexShrink: 0,
    width: glyph.md,
    height: glyph.md,
    color: "inherit",
    contentVisibility: "auto",
  },
  // WARNING: Chromium turns a <span> on the compositor, but an <svg> on the main thread, at a style pass a frame.
  ring: {
    display: "block",
    animationName: { default: turn, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "800ms",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
  track: { opacity: 0.25 },
});

export function Loader({
  className,
  style,
  xstyle,
}: {
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"Loader">;
}): ReactElement {
  return (
    <span aria-hidden="true" {...mergeStyleProps(props(styles.root, xstyle), className, style)}>
      <span {...props(styles.ring)}>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5}>
          <circle cx={8} cy={8} r={6.25} {...props(styles.track)} />
          <path d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25" strokeLinecap="round" />
        </svg>
      </span>
    </span>
  );
}
