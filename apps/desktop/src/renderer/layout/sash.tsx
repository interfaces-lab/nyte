import { layer, media } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactElement, Ref } from "react";

/**
 * The one resize handle: the sidebar's, the workbench's and every pane layout's separator. It owns
 * the gesture, the keys and the accessible value; the caller places it and decides what a move
 * means. A drag reports its distance from where it started, in the inline direction of the page,
 * so a right-to-left window moves the same way under the pointer.
 */

export type SashStep =
  | { readonly kind: "by"; readonly direction: -1 | 1; readonly large: boolean }
  | { readonly kind: "start" }
  | { readonly kind: "end" };

export type SashRule = "none" | "hover" | "always";

export interface SashProps {
  /** `vertical` sits between columns and changes widths; `horizontal` sits between rows. */
  readonly orientation: "vertical" | "horizontal";
  readonly label: string;
  readonly value: { readonly now: number; readonly min: number; readonly max: number };
  readonly valueText?: string;
  /**
   * The line the sash draws along its middle: `always`, as the divider between two panes that
   * share a surface; on `hover`, focus and drag only; or `none`, for a sash in a gap that already
   * parts what it resizes, which then shows the resize cursor and the keyboard's focus outline.
   */
  readonly rule?: SashRule;
  readonly onDragStart?: () => void;
  /** The pointer's distance from where the drag started, along the sash's axis, in pixels. */
  readonly onDrag: (delta: number) => void;
  /** `commit` is false when the drag was cancelled with Escape or by the system. */
  readonly onDragEnd: (commit: boolean, delta: number) => void;
  readonly onStep: (step: SashStep) => void;
  /** Double-click: back to the default size. */
  readonly onReset?: () => void;
  readonly title?: string;
  readonly style?: StyleXStyles;
  readonly inline?: CSSProperties;
  readonly ref?: Ref<HTMLDivElement>;
  readonly "data-nyte-separator"?: string;
}

interface Drag {
  readonly pointerId: number;
  readonly origin: number;
  readonly sign: 1 | -1;
  delta: number;
}

const styles = create({
  sash: {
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
    "--_sash-rule": {
      default: "var(--_sash-rest)",
      ":hover": { [media.hover]: role.strokeTertiary },
      ":focus-visible": role.strokeSecondary,
    },
    "--_sash-delay": { default: "0s", ":hover": { [media.hover]: "300ms" } },
  },
  ruleHover: { "--_sash-rest": "transparent" },
  ruleAlways: { "--_sash-rest": role.strokeQuaternary },
  ruleVertical: {
    "::after": {
      content: "''",
      position: "absolute",
      insetBlock: 0,
      insetInlineStart: "calc(50% - 0.5px)",
      width: 1,
      backgroundColor: "var(--_sash-rule)",
      transitionProperty: "background-color",
      transitionDuration: {
        default: motion.durationFast,
        "@media (prefers-reduced-motion: reduce)": "0s",
      },
      transitionDelay: "var(--_sash-delay)",
    },
  },
  ruleHorizontal: {
    "::after": {
      content: "''",
      position: "absolute",
      insetInline: 0,
      insetBlockStart: "calc(50% - 0.5px)",
      height: 1,
      backgroundColor: "var(--_sash-rule)",
      transitionProperty: "background-color",
      transitionDuration: {
        default: motion.durationFast,
        "@media (prefers-reduced-motion: reduce)": "0s",
      },
      transitionDelay: "var(--_sash-delay)",
    },
  },
  ruleActive: { "--_sash-rule": role.strokeSecondary, "--_sash-delay": "0s" },
});

export function Sash({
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
  style,
  inline,
  ref,
  ...data
}: SashProps): ReactElement {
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

    const step: SashStep | undefined =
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
    styles.sash,
    vertical ? styles.vertical : styles.horizontal,
    rule !== "none" && [
      styles.ruled,
      rule === "always" ? styles.ruleAlways : styles.ruleHover,
      vertical ? styles.ruleVertical : styles.ruleHorizontal,
      active && styles.ruleActive,
    ],
    style,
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
      className={sx.className}
      style={{ ...sx.style, ...inline }}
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
