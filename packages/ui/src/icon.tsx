import { create, keyframes, props, when } from "@stylexjs/stylex";
import { createContext, use, useState } from "react";
import type { CSSProperties, ReactElement, ReactNode } from "react";

import { FILLED_GLYPHS, GLYPHS } from "./glyphs/selected.generated.ts";
import type { FilledIconName, IconName } from "./icon-names.ts";
import { mergeStyleProps } from "./style.ts";
import { controlRoot } from "./styles/control.stylex.ts";
import { glyph, media } from "./styles/schema.stylex.ts";
import { motion } from "./styles/vars.stylex.ts";
import type { Restyle } from "./styles/contracts.ts";

export type { FilledIconName, IconName } from "./icon-names.ts";
export { ICON_NAMES } from "./icon-names.ts";

const hidden = { opacity: 0, scale: 0.25, filter: "blur(4px)" };

const shown = { opacity: 1, scale: 1, filter: "blur(0px)" };

const swapIn = keyframes({ from: hidden, to: shown });

const swapOut = keyframes({ from: shown, to: hidden });

const fadeIn = keyframes({ from: { opacity: 0 } });

const fadeOut = keyframes({ from: { opacity: 1 }, to: { opacity: 0 } });

const styles = create({
  frame: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  swap: { display: "inline-grid", flexShrink: 0 },
  splitPane: {
    fill: "currentColor",
    transformBox: "fill-box",
    opacity: {
      default: 0,
      [when.ancestor(":hover:not([data-disabled])", controlRoot)]: { default: 0, [media.hover]: 1 },
      [when.ancestor(":focus-visible", controlRoot)]: 1,
    },
    transitionProperty: "opacity, scale",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  splitRight: {
    transformOrigin: "left center",
    scale: {
      default: "0.5 1",
      [when.ancestor(":hover:not([data-disabled])", controlRoot)]: {
        default: "0.5 1",
        [media.hover]: "1",
      },
      [when.ancestor(":focus-visible", controlRoot)]: "1",
    },
  },
  splitDown: {
    transformOrigin: "center top",
    scale: {
      default: "1 0.5",
      [when.ancestor(":hover:not([data-disabled])", controlRoot)]: {
        default: "1 0.5",
        [media.hover]: "1",
      },
      [when.ancestor(":focus-visible", controlRoot)]: "1",
    },
  },
  pane: {
    transformBox: "fill-box",
    transitionProperty: "scale",
    transitionDuration: { default: "280ms", "@media (prefers-reduced-motion: reduce)": "0s" },
    transitionTimingFunction: motion.easeOutQuint,
  },
  paneLeft: { transformOrigin: "left center" },
  paneRight: { transformOrigin: "right center" },
  paneBottom: { transformOrigin: "center bottom" },
  paneNarrow: { scale: "calc(1 / 3) 1" },
  paneShort: { scale: "1 calc(1 / 3)" },
  sieveLine: {
    transformBox: "fill-box",
    transformOrigin: "center",
    transitionProperty: "scale",
    transitionDuration: {
      default: motion.durationSlow,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeStandard,
  },
  sieveMiddle: { transitionDelay: "30ms" },
  sieveBottom: { transitionDelay: "60ms" },
  sieveMiddleOpen: { scale: "0.7 1" },
  sieveBottomOpen: { scale: "0.35 1" },
  swapLayer: { display: "inline-grid", gridArea: "1 / 1" },
  swapIn: {
    animationName: { default: swapIn, "@media (prefers-reduced-motion: reduce)": fadeIn },
    animationDuration: { default: "300ms", "@media (prefers-reduced-motion: reduce)": "150ms" },
    animationTimingFunction: motion.easeOutQuint,
  },
  swapOut: {
    opacity: 0,
    animationName: { default: swapOut, "@media (prefers-reduced-motion: reduce)": fadeOut },
    animationDuration: { default: "300ms", "@media (prefers-reduced-motion: reduce)": "150ms" },
    animationTimingFunction: motion.easeOutQuint,
    animationFillMode: "forwards",
  },
});

const glyphSizes = create({
  "2xs": { width: glyph["2xs"], height: glyph["2xs"] },
  xs: { width: glyph.xs, height: glyph.xs },
  sm: { width: glyph.sm, height: glyph.sm },
  md: { width: glyph.md, height: glyph.md },
  lg: { width: glyph.lg, height: glyph.lg },
});

/** An icon's width and height, from 10px (`2xs`) to 20px (`lg`). */
export type GlyphSize = keyof typeof glyphSizes;

const ControlGlyphContext = createContext(false);

export function ControlGlyphs({ children }: { readonly children: ReactNode }): ReactElement {
  return <ControlGlyphContext value={true}>{children}</ControlGlyphContext>;
}

interface IconFrameProps {
  readonly size: GlyphSize;
  readonly label?: string;
  readonly children: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"Icon">;
}

function IconFrame({
  size,
  label,
  children,
  className,
  style,
  xstyle,
}: IconFrameProps): ReactElement {
  const controlled = use(ControlGlyphContext);
  const a11y = label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label };
  const frame = mergeStyleProps(props(styles.frame, glyphSizes[size], xstyle), className, style);

  return (
    <span
      {...a11y}
      data-nyte-icon=""
      {...frame}
      style={controlled ? { ...frame.style, color: "inherit", opacity: 1 } : frame.style}
    >
      {children}
    </span>
  );
}

export type IconProps = {
  /** Defaults to `md`, 16px. */
  readonly size?: GlyphSize;
  readonly label?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"Icon">;
} & (
  | { readonly name: IconName; readonly variant?: "outlined" }
  | { readonly name: FilledIconName; readonly variant: "filled" }
);

export function Icon(iconProps: IconProps): ReactElement {
  const { size = "md", label, className, style, xstyle } = iconProps;

  const Glyph =
    iconProps.variant === "filled" ? FILLED_GLYPHS[iconProps.name] : GLYPHS[iconProps.name];

  return (
    <IconFrame size={size} label={label} className={className} style={style} xstyle={xstyle}>
      <Glyph size="100%" />
    </IconFrame>
  );
}

function glyphKey(iconProps: IconProps): string {
  return `${iconProps.variant ?? "outlined"}:${iconProps.name}`;
}

export function IconSwap(iconProps: IconProps): ReactElement {
  const [swap, setSwap] = useState<{ shown: IconProps; leaving?: IconProps }>({
    shown: iconProps,
  });

  if (glyphKey(swap.shown) !== glyphKey(iconProps)) {
    setSwap({ shown: iconProps, leaving: swap.shown });
  }

  return (
    <span {...props(styles.swap)}>
      {swap.leaving && (
        <span
          key={glyphKey(swap.leaving)}
          aria-hidden="true"
          onAnimationEnd={() => setSwap(({ shown }) => ({ shown }))}
          {...props(styles.swapLayer, styles.swapOut)}
        >
          <Icon {...swap.leaving} />
        </span>
      )}
      <span key={glyphKey(iconProps)} {...props(styles.swapLayer, swap.leaving && styles.swapIn)}>
        <Icon {...iconProps} />
      </span>
    </span>
  );
}

export type PanelSide = "left" | "right" | "bottom";

const PANES = {
  left: {
    rect: { x: 5.5, y: 7.5, width: 4.5, height: 9 },
    origin: styles.paneLeft,
    hidden: styles.paneNarrow,
  },
  right: {
    rect: { x: 14, y: 7.5, width: 4.5, height: 9 },
    origin: styles.paneRight,
    hidden: styles.paneNarrow,
  },
  bottom: {
    rect: { x: 5.5, y: 12, width: 13, height: 4.5 },
    origin: styles.paneBottom,
    hidden: styles.paneShort,
  },
} as const;

const PANEL_FRAME = { x: 2.75, y: 4.75, width: 18.5, height: 14.5, rx: 2 } as const;

export function PanelToggleIcon({
  side,
  visible,
  size = "md",
}: {
  readonly side: PanelSide;
  readonly visible: boolean;
  readonly size?: GlyphSize;
}): ReactElement {
  const pane = PANES[side];

  return (
    <IconFrame size={size}>
      <svg
        aria-hidden="true"
        width="100%"
        height="100%"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect {...PANEL_FRAME} stroke="currentColor" strokeWidth={1.5} />
        <rect
          {...pane.rect}
          rx={0.75}
          fill="currentColor"
          {...props(styles.pane, pane.origin, !visible && pane.hidden)}
        />
      </svg>
    </IconFrame>
  );
}

/** Three lines in a circle that narrow, one after the other, into a funnel while `open` is true. */
export function FilterToggleIcon({
  open,
  size = "md",
}: {
  readonly open: boolean;
  readonly size?: GlyphSize;
}): ReactElement {
  return (
    <IconFrame size={size}>
      <svg
        aria-hidden="true"
        width="100%"
        height="100%"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle cx={12} cy={12} r={9.25} />
        <path d="M7.75 9H16.25" {...props(styles.sieveLine)} />
        <path
          d="M7.75 12H16.25"
          {...props(styles.sieveLine, styles.sieveMiddle, open && styles.sieveMiddleOpen)}
        />
        <path
          d="M7.75 15H16.25"
          {...props(styles.sieveLine, styles.sieveBottom, open && styles.sieveBottomOpen)}
        />
      </svg>
    </IconFrame>
  );
}

export type SplitSide = "right" | "down";

const SPLITS = {
  right: {
    divider: "M12 4.75V19.25",
    pane: "M12 4.75H19.25C20.3546 4.75 21.25 5.64543 21.25 6.75V17.25C21.25 18.3546 20.3546 19.25 19.25 19.25H12V4.75Z",
    grow: styles.splitRight,
  },
  down: {
    divider: "M2.75 12H21.25",
    pane: "M2.75 12H21.25V17.25C21.25 18.3546 20.3546 19.25 19.25 19.25H4.75C3.64543 19.25 2.75 18.3546 2.75 17.25V12Z",
    grow: styles.splitDown,
  },
} as const;

export function SplitPreviewIcon({
  side,
  size = "md",
}: {
  readonly side: SplitSide;
  readonly size?: GlyphSize;
}): ReactElement {
  const split = SPLITS[side];

  return (
    <IconFrame size={size}>
      <svg
        aria-hidden="true"
        width="100%"
        height="100%"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={split.pane} {...props(styles.splitPane, split.grow)} />
        <rect {...PANEL_FRAME} stroke="currentColor" strokeWidth={1.5} />
        <path d={split.divider} stroke="currentColor" strokeWidth={1.5} />
      </svg>
    </IconFrame>
  );
}
