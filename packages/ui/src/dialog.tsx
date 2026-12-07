import { Dialog } from "@base-ui/react/dialog";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { dialog, layer, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { surfaceTheme } from "./surface-theme.ts";
import type { Tint } from "./surface-theme.ts";
import { text } from "./styles/text.stylex.ts";
import { motion, role, type } from "./styles/vars.stylex.ts";

const styles = create({
  backdrop: {
    position: "fixed",
    inset: 0,
    zIndex: layer.dialogBackdrop,
    backgroundColor: role.bgScrim,
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  popup: {
    boxSizing: "border-box",
    position: "fixed",
    top: "50%",
    left: "50%",
    zIndex: layer.dialog,
    display: "flex",
    flexDirection: "column",
    gap: dialog.gap,
    width: `min(${dialog.width}, calc(100vw - 48px))`,
    maxHeight: "calc(100dvh - 48px)",
    padding: dialog.padding,
    overflowY: "auto",
    overscrollBehavior: "contain",
    containerType: "inline-size",
    borderRadius: dialog.radius,
    outline: "none",
    color: role.contentPrimary,
    transform: "translate(-50%, -50%)",
    transformOrigin: "center",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  header: { display: "flex", flexDirection: "column", gap: space.s1 },
  title: {
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightSemibold,
  },
  description: {
    margin: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
  },
  footer: {
    display: "flex",
    flexDirection: { default: "row", "@container (max-width: 320px)": "column-reverse" },
    justifyContent: "flex-end",
    gap: space.s2,
  },
});

function DialogPopup({
  tint,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Dialog.Popup.Props, Restyle<"Dialog.Popup">> & {
  readonly tint?: Tint;
}): ReactElement {
  return (
    <Dialog.Portal>
      <Dialog.Backdrop data-slot="dialog-backdrop" {...props(styles.backdrop)} />
      <Dialog.Popup
        data-slot="dialog-popup"
        {...rest}
        {...mergeStyleProps(
          props(
            tint !== undefined && surfaceTheme[tint],
            floatingSurfaceStyles.scaleMotion,
            styles.popup,
            floatingSurfaceStyles.material,
            floatingSurfaceStyles.modalPopup,
            hairline.ringAfter,
            xstyle,
          ),
          className,
          style,
        )}
      />
    </Dialog.Portal>
  );
}

const dialogParts = {
  Root: Dialog.Root,
  Trigger: styled("Dialog.Trigger", Dialog.Trigger),
  Popup: DialogPopup,
  Header: styled("Dialog.Header", "div", styles.header, "dialog-header"),
  Title: styled("Dialog.Title", Dialog.Title, [text.lg, styles.title], "dialog-title"),
  Description: styled("Dialog.Description", Dialog.Description, [text.base, styles.description]),
  Footer: styled("Dialog.Footer", "div", styles.footer, "dialog-footer"),
  Close: styled("Dialog.Close", Dialog.Close),
};

export { dialogParts as Dialog };
