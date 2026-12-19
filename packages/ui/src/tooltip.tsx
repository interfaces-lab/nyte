import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { Kbd } from "./kbd.tsx";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { layer, radius, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text } from "./styles/text.stylex.ts";
import { motion, role, shadow, type } from "./styles/vars.stylex.ts";

const styles = create({
  positioner: { zIndex: layer.tooltip, outline: "none" },
  popup: {
    maxWidth: 260,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.bgElevated,
    boxShadow: shadow.shadowMdOutline,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
    textWrap: "balance",
    whiteSpace: "pre-line",
    overflowWrap: "anywhere",
    userSelect: "none",
    transitionProperty: {
      default: "opacity, transform",
      "[data-instant]": "none",
    },
    transitionDuration: {
      default: motion.durationFast,
      "[data-instant]": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  shortcut: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingInlineEnd: space.s1,
  },
});

/**
 * The timing `TooltipProvider` uses, in milliseconds: `delay` before a tooltip opens, `closeDelay`
 * before it closes, and `timeout`, how soon after one closes the next opens without waiting.
 */
export const tooltipTiming = { delay: 300, closeDelay: 100, timeout: 200 } as const;

/** Sets Nyte's tooltip timing for every tooltip inside it. Put one near the root of the app. */
export function TooltipProvider({
  delay = tooltipTiming.delay,
  closeDelay = tooltipTiming.closeDelay,
  timeout = tooltipTiming.timeout,
  ...rest
}: TooltipPrimitive.Provider.Props): ReactElement {
  return (
    <TooltipPrimitive.Provider delay={delay} closeDelay={closeDelay} timeout={timeout} {...rest} />
  );
}

/** A short label beside a control, shown on hover or keyboard focus. */
export const Tooltip = TooltipPrimitive.Root;

/**
 * The control the tooltip belongs to. It drops the control's `title`, so the browser's own tooltip
 * doesn't show as well.
 */
export function TooltipTrigger(props: TooltipPrimitive.Trigger.Props): ReactElement {
  return <TooltipPrimitive.Trigger {...props} title={undefined} />;
}

/** The tooltip, with its own portal and positioner. `shortcut` shows keycaps after the label. */
export function TooltipContent({
  anchor,
  side = "bottom",
  align,
  sideOffset = 6,
  alignOffset,
  shortcut = [],
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<TooltipPrimitive.Popup.Props, Restyle<"TooltipContent">> &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "anchor" | "side" | "align" | "sideOffset" | "alignOffset"
  > & {
    readonly shortcut?: readonly string[];
  }): ReactElement {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        positionMethod="fixed"
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={8}
        {...props(styles.positioner)}
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          {...mergeStyleProps(
            props(
              text.sm,
              floatingMotion.side,
              styles.popup,
              shortcut.length > 0 && styles.shortcut,
              xstyle,
            ),
            className,
            style,
          )}
          {...rest}
        >
          {children}
          {shortcut.length > 0 && <Kbd keys={shortcut} />}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}
