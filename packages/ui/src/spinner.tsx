import { create, keyframes, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef } from "react";
import type { CSSProperties, ReactElement } from "react";

import { glyph, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { SPINNER_DISC_STRIP, SPINNER_LIT_STRIP, SPINNER_SIZE } from "./spinner-frames.ts";

const FRAME_COUNT = 16;

const LOOP_MS = 1600;

const STILL_FRAME = 6;

const shift = (frame: number) => `translateX(${(-100 * frame) / FRAME_COUNT}%)`;

const phases = keyframes({
  from: { transform: shift(0) },
  to: { transform: shift(FRAME_COUNT) },
});

const styles = create({
  root: {
    display: "inline-block",
    flexShrink: 0,
    overflow: "hidden",
    color: "inherit",
  },
  strip: {
    display: "block",
    width: `${FRAME_COUNT * 100}%`,
    height: "100%",
    transform: {
      default: null,
      "@media (prefers-reduced-motion: reduce)": shift(STILL_FRAME),
    },
    animationName: { default: phases, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: `${LOOP_MS}ms`,
    animationTimingFunction: `steps(${FRAME_COUNT})`,
    animationIterationCount: "infinite",
    animationDelay: "calc(0ms - var(--moon-sync, 0ms))",
  },
  sprite: { display: "block", width: "100%", height: "100%" },
  earthshine: { opacity: 0.26 },
});

const sizeStyles = create({
  xs: { width: glyph.xs, height: glyph.xs },
  sm: { width: glyph.sm, height: glyph.sm },
  md: { width: glyph.md, height: glyph.md },
  lg: { width: glyph.lg, height: glyph.lg },
  xl: { width: space.s6, height: space.s6 },
  "2xl": { width: space.s8, height: space.s8 },
});

/** A {@linkcode Spinner}'s width and height, from 12px (`xs`) to 32px (`2xl`). */
export type SpinnerSize = keyof typeof sizeStyles;

/** A moon that cycles through its phases while an AI agent works. For other loading, use `Loader`. */
export function Spinner({
  size = "md",
  label,
  className,
  style,
  xstyle,
}: {
  readonly size?: SpinnerSize;
  readonly label?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"Spinner">;
}): ReactElement {
  const root = useRef<HTMLSpanElement>(null);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- sets the animation phase before the first frame paints
  useLayoutEffect(() => {
    root.current?.style.setProperty("--moon-sync", `${performance.now() % LOOP_MS}ms`);
  }, []);

  const a11y =
    label === undefined ? { "aria-hidden": true } : { role: "status", "aria-label": label };

  return (
    <span
      ref={root}
      data-slot="spinner"
      {...a11y}
      {...mergeStyleProps(props(styles.root, sizeStyles[size], xstyle), className, style)}
    >
      <span {...props(styles.strip)}>
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${FRAME_COUNT * SPINNER_SIZE} ${SPINNER_SIZE}`}
          fill="currentColor"
          shapeRendering="crispEdges"
          {...props(styles.sprite)}
        >
          <path d={SPINNER_DISC_STRIP} {...props(styles.earthshine)} />
          <path d={SPINNER_LIT_STRIP} />
        </svg>
      </span>
    </span>
  );
}
