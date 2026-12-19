import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactElement, Ref } from "react";

import { mergeStyleProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { layer, media } from "./styles/schema.stylex.ts";
import { appearance, motion, role } from "./styles/vars.stylex.ts";

/** A key press on a {@linkcode ResizeHandle}: a step toward the start or end, or all the way. */
export type ResizeStep =
  | {
      readonly kind: "by";
      /** -1 toward the start, 1 toward the end, in the page's reading direction. */
      readonly direction: -1 | 1;
      /** True while Shift is held, for a larger step. */
      readonly large: boolean;
    }
  | { readonly kind: "start" }
  | { readonly kind: "end" };

/** The props of {@linkcode ResizeHandle}. */
export interface ResizeHandleProps {
  /** `vertical` sits between columns and changes widths. `horizontal` sits between rows. */
  readonly orientation: "vertical" | "horizontal";
  /** The accessible name, such as "Resize sidebar". */
  readonly label: string;
  /** The size the handle controls now and its limits, for screen readers. */
  readonly value: { readonly now: number; readonly min: number; readonly max: number };
  /** The value as screen readers should read it, such as "40%". */
  readonly valueText?: string;
  /** When the line along the handle's middle shows. Defaults to `hover`. */
  readonly rule?: "none" | "hover" | "always";
  /** Runs when a drag starts. */
  readonly onDragStart?: () => void;
  /** Runs as the pointer moves, with its distance in pixels from where the drag started. */
  readonly onDrag: (delta: number) => void;
  /** Runs when the drag ends. `commit` is false when Escape or the system cancelled it. */
  readonly onDragEnd: (commit: boolean, delta: number) => void;
  /** Runs on an arrow key, Home or End. */
  readonly onStep: (step: ResizeStep) => void;
  /** Runs on a double-click, usually to go back to the default size. */
  readonly onReset?: () => void;
  /** The tooltip, such as a hint that a double-click resets the size. */
  readonly title?: string;
  /** A class name for the handle. */
  readonly className?: string;
  /** Inline styles for the handle. */
  readonly style?: CSSProperties;
  /** StyleX styles that place the handle along the edge it resizes. */
  readonly xstyle?: Restyle<"ResizeHandle">;
  /** The handle's element. */
  readonly ref?: Ref<HTMLDivElement>;
  /** Data attributes, passed to the handle's element. */
  readonly [data: `data-${string}`]: string | undefined;
}

interface Drag {
  readonly pointerId: number;
  readonly origin: number;
  readonly sign: 1 | -1;
  delta: number;
}

const styles = create({
  handle: {
    position: "absolute",
    zIndex: layer.sash,
    padding: 0,
    borderStyle: "none",
    backgroundColor: "transparent",
    touchAction: "none",
    WebkitAppRegion: "no-drag",
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 1,
    outlineColor: appearance.focusRing,
    outlineOffset: -1,
  },
  vertical: { cursor: "col-resize" },
  horizontal: { cursor: "row-resize" },
  ruled: {
    "--_handle-rule": {
      default: "var(--_handle-rest)",
      ":hover": { [media.hover]: role.strokeTertiary },
      ":focus-visible": role.strokeSecondary,
    },
    "--_handle-delay": { default: "0s", ":hover": { [media.hover]: "300ms" } },
  },
  ruleHover: { "--_handle-rest": "transparent" },
  ruleAlways: { "--_handle-rest": role.strokeQuaternary },
  ruleVertical: {
    "::after": {
      content: "''",
      position: "absolute",
      insetBlock: 0,
      insetInlineStart: "calc(50% - 0.5px)",
      width: 1,
      backgroundColor: "var(--_handle-rule)",
      transitionProperty: "background-color",
      transitionDuration: {
        default: motion.durationFast,
        "@media (prefers-reduced-motion: reduce)": "0s",
      },
      transitionDelay: "var(--_handle-delay)",
    },
  },
  ruleHorizontal: {
    "::after": {
      content: "''",
      position: "absolute",
      insetInline: 0,
      insetBlockStart: "calc(50% - 0.5px)",
      height: 1,
      backgroundColor: "var(--_handle-rule)",
      transitionProperty: "background-color",
      transitionDuration: {
        default: motion.durationFast,
        "@media (prefers-reduced-motion: reduce)": "0s",
      },
      transitionDelay: "var(--_handle-delay)",
    },
  },
  ruleActive: { "--_handle-rule": role.strokeSecondary, "--_handle-delay": "0s" },
});

/**
 * The handle between two panes that people drag, or move with the arrow keys, to resize them. It
 * reports the gesture and the keys, and you decide what they do to the sizes. A drag reports its
 * distance from where it started in the page's reading direction, so it follows the pointer in a
 * right-to-left layout too.
 */
export function ResizeHandle({
  orientation,
  label,
  value,
  valueText,
  rule = "hover",
  onDragStart,
  onDrag,
  onDragEnd,
  onStep,
  onReset,
  title,
  className,
  style,
  xstyle,
  ref,
  ...data
}: ResizeHandleProps): ReactElement {
  const drag = useRef<Drag | undefined>(undefined);
  const [active, setActive] = useState(false);
  const vertical = orientation === "vertical";

  const end = (element: HTMLElement, commit: boolean): void => {
    const current = drag.current;

    if (current === undefined) return;
    drag.current = undefined;

    if (element.hasPointerCapture(current.pointerId)) {
      element.releasePointerCapture(current.pointerId);
    }
    setActive(false);
    onDragEnd(commit, current.delta);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    const rtl = vertical && getComputedStyle(event.currentTarget).direction === "rtl";

    drag.current = {
      pointerId: event.pointerId,
      origin: vertical ? event.clientX : event.clientY,
      sign: rtl ? -1 : 1,
      delta: 0,
    };
    setActive(true);
    onDragStart?.();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current;

    if (current === undefined || current.pointerId !== event.pointerId) return;
    current.delta = ((vertical ? event.clientX : event.clientY) - current.origin) * current.sign;
    onDrag(current.delta);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape" && drag.current !== undefined) {
      event.preventDefault();
      end(event.currentTarget, false);

      return;
    }

    const back = vertical ? "ArrowLeft" : "ArrowUp";
    const forth = vertical ? "ArrowRight" : "ArrowDown";
    const rtl = vertical && getComputedStyle(event.currentTarget).direction === "rtl";

    const step: ResizeStep | undefined =
      event.key === back
        ? { kind: "by", direction: rtl ? 1 : -1, large: event.shiftKey }
        : event.key === forth
          ? { kind: "by", direction: rtl ? -1 : 1, large: event.shiftKey }
          : event.key === "Home"
            ? { kind: "start" }
            : event.key === "End"
              ? { kind: "end" }
              : undefined;

    if (step === undefined) return;
    event.preventDefault();
    onStep(step);
  };

  const sx = props(
    styles.handle,
    vertical ? styles.vertical : styles.horizontal,
    rule !== "none" && [
      styles.ruled,
      rule === "always" ? styles.ruleAlways : styles.ruleHover,
      vertical ? styles.ruleVertical : styles.ruleHorizontal,
      active && styles.ruleActive,
    ],
    xstyle,
  );

  return (
    <div
      ref={ref}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={value.min}
      aria-valuemax={value.max}
      aria-valuenow={value.now}
      aria-valuetext={valueText}
      title={title}
      data-state={active ? "dragging" : undefined}
      {...data}
      {...mergeStyleProps(sx, className, style)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => end(event.currentTarget, true)}
      onPointerCancel={(event) => end(event.currentTarget, false)}
      onLostPointerCapture={(event) => end(event.currentTarget, true)}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
    />
  );
}
