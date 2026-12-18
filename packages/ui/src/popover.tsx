import { Popover } from "@base-ui/react/popover";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { radius, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text } from "./styles/text.stylex.ts";
import { role, type } from "./styles/vars.stylex.ts";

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
          floatingMotion.scale,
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

/** A small floating panel that opens from a trigger and stays next to it, for a picker or a short form. */
const popoverParts = {
  /** Holds the open state. Renders nothing itself. */
  Root: Popover.Root,
  /** Opens and closes the popover when pressed. */
  Trigger: Popover.Trigger,
  /** Moves the positioner and popup to the end of the document. */
  Portal: Popover.Portal,
  /** An unstyled layer behind the popup. */
  Backdrop: styled("Popover.Backdrop", Popover.Backdrop, undefined, "popover-backdrop"),
  /** Places the popup beside the trigger and keeps it inside the window. */
  Positioner: PopoverPositioner,
  /** The panel, with Nyte's floating background, border and shadow. */
  Popup: PopoverPopup,
  /** An unstyled element that points from the popup to the trigger. */
  Arrow: Popover.Arrow,
  /** Wraps the content so it can animate when the popover moves between triggers. */
  Viewport: Popover.Viewport,
  /** A heading inside the panel, which also labels it for screen readers. */
  Title: styled("Popover.Title", Popover.Title, [text.base, styles.title]),
  /** Secondary text inside the panel, which also describes it for screen readers. */
  Description: styled("Popover.Description", Popover.Description, [text.base, styles.description]),
  /** Closes the popover when pressed. */
  Close: Popover.Close,
  /** Makes a handle that opens one popover from several triggers. */
  createHandle: Popover.createHandle,
};

export { popoverParts as Popover };
