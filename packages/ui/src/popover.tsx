import { Popover } from "@base-ui/react/popover";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { radius, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text } from "./styles/text.stylex.ts";
import { motion, role, type } from "./styles/vars.stylex.ts";

const styles = create({
  popup: {
    maxHeight: "var(--available-height)",
    padding: space.s2,
    borderRadius: radius.card,
    outline: "none",
    color: role.contentPrimary,
    overflowX: "hidden",
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  motion: {
    transformOrigin: "var(--transform-origin)",
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    scale: {
      default: 1,
      "[data-starting-style]": 0.95,
      "[data-ending-style]": 0.95,
      "@media (prefers-reduced-motion: reduce)": 1,
    },
    transitionProperty: "opacity, scale",
    transitionDuration: motion.durationSlow,
    transitionTimingFunction: motion.easeStandard,
  },
  anchorWidth: { width: "var(--anchor-width)", minWidth: 0 },
  title: {
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  description: {
    margin: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
  },
});

function PopoverPositioner({
  positionMethod = "fixed",
  collisionPadding = 8,
  className,
  style,
  xstyle,
  ...rest
}: StyledProps<Popover.Positioner.Props, Restyle<"Popover.Positioner">>): ReactElement {
  return (
    <Popover.Positioner
      positionMethod={positionMethod}
      collisionPadding={collisionPadding}
      {...mergeStyleProps(props(floatingSurfaceStyles.positioner, xstyle), className, style)}
      {...rest}
    />
  );
}

function PopoverPopup({
  matchAnchorWidth = false,
  className,
  style,
  xstyle,
  ...rest
}: StyledProps<Popover.Popup.Props, Restyle<"Popover.Popup">> & {
  readonly matchAnchorWidth?: boolean;
}): ReactElement {
  return (
    <Popover.Popup
      data-slot="popover-popup"
      {...mergeStyleProps(
        props(
          text.base,
          floatingSurfaceStyles.popup,
          styles.popup,
          styles.motion,
          matchAnchorWidth && styles.anchorWidth,
          xstyle,
        ),
        className,
        style,
      )}
      {...rest}
    />
  );
}

const popoverParts = {
  Root: Popover.Root,
  Trigger: Popover.Trigger,
  Portal: Popover.Portal,
  Backdrop: styled("Popover.Backdrop", Popover.Backdrop, undefined, "popover-backdrop"),
  Positioner: PopoverPositioner,
  Popup: PopoverPopup,
  Arrow: Popover.Arrow,
  Viewport: Popover.Viewport,
  Title: styled("Popover.Title", Popover.Title, [text.base, styles.title]),
  Description: styled("Popover.Description", Popover.Description, [text.base, styles.description]),
  Close: Popover.Close,
  createHandle: Popover.createHandle,
};

export { popoverParts as Popover };
