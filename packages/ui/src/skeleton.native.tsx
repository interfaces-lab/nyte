import { useState } from "react";
import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import type { SkeletonGroupOptions, SkeletonOptions } from "./skeleton.types.ts";
import { radius, role, space } from "./tokens.native.ts";
import { useMountEffect } from "./use-mount-effect.ts";
import { useTick } from "./use-tick.native.ts";

const PULSE_MS = 800;

const GROUP_DELAY_MS = 200;

const styles = css.create({
  shape: {
    flexShrink: 0,
    backgroundColor: role.bgMutedTranslucent,
    transitionProperty: "opacity",
    transitionDuration: `${PULSE_MS}ms`,
    transitionTimingFunction: "ease-in-out",
  },
  dim: { opacity: { default: 0.55, "@media (prefers-reduced-motion: reduce)": 1 } },
  bright: { opacity: 1 },
  text: { height: space.s3, borderRadius: radius.pill },
  block: { borderRadius: radius.card, borderCurve: "continuous" },
  width: (width: number | string) => ({ width }),
  height: (height: number | string) => ({ height }),
  group: {
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: "150ms",
    transitionTimingFunction: "ease-out",
  },
  shown: { opacity: 1 },
});

/** The props of {@linkcode Skeleton}: an `html.div`'s props, its shape and its size. */
export type SkeletonProps = Omit<ComponentProps<typeof html.div>, "children"> & SkeletonOptions;

/**
 * A pulsing shape that holds the place of content still loading, such as a line of text or a
 * card. Every skeleton pulses in step. Put the skeletons of one view in `Skeleton.Group`, which
 * tells VoiceOver the view is loading and appears after a short delay, so content that loads
 * quickly never flashes.
 */
export function Skeleton({
  variant = "text",
  width = "100%",
  height,
  style,
  ...rest
}: SkeletonProps): ReactElement {
  const bright = useTick(PULSE_MS) % 2 === 1;

  return (
    <html.div
      aria-hidden
      {...rest}
      style={[
        styles.shape,
        bright ? styles.bright : styles.dim,
        styles[variant],
        styles.width(width),
        height !== undefined && styles.height(height),
        style,
      ]}
    />
  );
}

/** The props of `Skeleton.Group`: an `html.div`'s props and what is loading. */
export type SkeletonGroupProps = Omit<ComponentProps<typeof html.div>, "style"> &
  SkeletonGroupOptions;

function SkeletonGroup({ label, ...rest }: SkeletonGroupProps): ReactElement {
  const [shown, setShown] = useState(false);

  useMountEffect(() => {
    const timer = setTimeout(() => setShown(true), GROUP_DELAY_MS);

    return () => clearTimeout(timer);
  });

  return (
    <html.div
      role="status"
      aria-label={label}
      {...rest}
      style={[styles.group, shown && styles.shown]}
    />
  );
}

Skeleton.Group = SkeletonGroup;
