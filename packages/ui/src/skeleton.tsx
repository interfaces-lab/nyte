import { create, keyframes, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { radius, space } from "./styles/schema.stylex.ts";
import { role } from "./styles/vars.stylex.ts";

const reveal = keyframes({
  "0%": { opacity: 0 },
  "100%": { opacity: 1 },
});

const pulse = keyframes({
  "0%": { opacity: 0.55 },
  "50%": { opacity: 1 },
  "100%": { opacity: 0.55 },
});

const styles = create({
  shape: {
    flexShrink: 0,
    backgroundColor: role.bgMutedTranslucent,
    animationName: { default: pulse, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "1.6s",
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  text: { height: space.s3, borderRadius: radius.pill },
  block: { borderRadius: radius.card },
  width: (width: number | string) => ({ width }),
  height: (height: number | string) => ({ height }),
  group: {
    animationName: reveal,
    animationDelay: "200ms",
    animationDuration: "150ms",
    animationFillMode: "both",
    animationTimingFunction: "ease-out",
  },
});

/** The props of {@linkcode Skeleton}: a `div`'s props, its shape and its size. */
export type SkeletonProps = Omit<
  StyledProps<ComponentProps<"div">, Restyle<"Skeleton">>,
  "children"
> & {
  readonly variant?: "text" | "block";
  readonly width?: number | string;
  readonly height?: number | string;
};

/**
 * A pulsing shape that holds the place of content still loading, such as a line of text or a
 * card. Put the skeletons of one view in `Skeleton.Group`, which tells screen readers the view is
 * loading and appears after a short delay, so content that loads quickly never flashes.
 */
export function Skeleton({
  variant = "text",
  width = "100%",
  height,
  className,
  style,
  xstyle,
  ...rest
}: SkeletonProps): ReactElement {
  return (
    <div
      aria-hidden="true"
      {...rest}
      {...mergeStyleProps(
        props(
          styles.shape,
          styles[variant],
          styles.width(width),
          height !== undefined && styles.height(height),
          xstyle,
        ),
        className,
        style,
      )}
    />
  );
}

/** The props of `Skeleton.Group`: a `div`'s props and what is loading. */
export type SkeletonGroupProps = Omit<ComponentProps<"div">, "className" | "style"> & {
  readonly label: string;
};

function SkeletonGroup({ label, ...rest }: SkeletonGroupProps): ReactElement {
  return <div role="status" aria-label={label} {...rest} {...props(styles.group)} />;
}

Skeleton.Group = SkeletonGroup;
