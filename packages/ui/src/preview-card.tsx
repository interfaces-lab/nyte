import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { radius, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text } from "./styles/text.stylex.ts";
import { role } from "./styles/vars.stylex.ts";

const styles = create({
  positioner: { pointerEvents: "none" },
  popup: {
    pointerEvents: "auto",
    display: "flex",
    flexDirection: "column",
    width: "max-content",
    maxWidth: "min(260px, var(--available-width))",
    padding: space.s2,
    borderRadius: radius.control,
    outline: "none",
    color: role.contentPrimary,
  },
});

export const PreviewCard = PreviewCardPrimitive.Root;

export const PreviewCardTrigger = PreviewCardPrimitive.Trigger;

export const createPreviewCardHandle = PreviewCardPrimitive.createHandle;

export function PreviewCardContent({
  anchor,
  side,
  align,
  sideOffset = 4,
  alignOffset,
  collisionAvoidance,
  material = "glass",
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<PreviewCardPrimitive.Popup.Props, Restyle<"PreviewCardContent">> &
  Pick<
    PreviewCardPrimitive.Positioner.Props,
    "anchor" | "side" | "align" | "sideOffset" | "alignOffset" | "collisionAvoidance"
  > & {
    readonly material?: "glass" | "solid";
  }): ReactElement {
  return (
    <PreviewCardPrimitive.Portal>
      <PreviewCardPrimitive.Positioner
        positionMethod="fixed"
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionAvoidance={collisionAvoidance}
        collisionPadding={8}
        {...props(floatingSurfaceStyles.positioner, styles.positioner)}
      >
        <PreviewCardPrimitive.Popup
          data-slot="preview-card-content"
          {...mergeStyleProps(
            props(
              text.base,
              floatingSurfaceStyles.popup,
              material === "solid" && floatingSurfaceStyles.solidPopup,
              styles.popup,
              floatingMotion.scale,
              xstyle,
            ),
            className,
            style,
          )}
          {...rest}
        />
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  );
}
