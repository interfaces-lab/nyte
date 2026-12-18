import { Dialog } from "@base-ui/react/dialog";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { layer, radius, space } from "./styles/schema.stylex.ts";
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
    pointerEvents: { default: null, "[data-closed]": "none" },
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    transitionProperty: "opacity",
    transitionDuration: motion.durationSlow,
    transitionTimingFunction: motion.easeStandard,
  },
  popup: {
    boxSizing: "border-box",
    position: "fixed",
    top: "50%",
    left: "50%",
    zIndex: layer.dialog,
    display: "flex",
    flexDirection: "column",
    gap: space.s4,
    width: "min(448px, calc(100vw - 48px))",
    maxHeight: "calc(100dvh - 48px)",
    padding: space.s4,
    overflowY: "auto",
    overscrollBehavior: "contain",
    containerType: "inline-size",
    borderRadius: radius.card,
    outline: "none",
    color: role.contentPrimary,
    pointerEvents: { default: null, "[data-closed]": "none" },
    // WARNING: centering with `transform` makes the entrance `scale` drift the popup off-center.
    translate: "-50% -50%",
    transformOrigin: "center",
  },
  header: { display: "flex", flexDirection: "column", gap: space.s1 },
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
  footer: {
    display: "grid",
    gridAutoFlow: { default: "column", "@container (max-width: 320px)": "row" },
    gridAutoColumns: "1fr",
    justifyContent: "end",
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
            floatingMotion.scale,
            styles.popup,
            floatingSurfaceStyles.material,
            floatingSurfaceStyles.modalPopup,
            hairline.floatingRing,
            xstyle,
          ),
          className,
          style,
        )}
      />
    </Dialog.Portal>
  );
}

/** A modal panel in the middle of the window, for a short task the user finishes or cancels. */
const dialogParts = {
  /** Holds the open state. Renders nothing itself. */
  Root: Dialog.Root,
  /** Opens the dialog when pressed. */
  Trigger: styled("Dialog.Trigger", Dialog.Trigger),
  /** The panel, with its own portal and backdrop. `tint` gives it a hue. */
  Popup: DialogPopup,
  /** Stacks the title and description. */
  Header: styled("Dialog.Header", "div", styles.header, "dialog-header"),
  /** The heading, which also labels the dialog for screen readers. */
  Title: styled("Dialog.Title", Dialog.Title, [text.lg, styles.title], "dialog-title"),
  /** Secondary text under the title, which also describes the dialog for screen readers. */
  Description: styled("Dialog.Description", Dialog.Description, [text.base, styles.description]),
  /** Lays the buttons out in equal widths, stacking them in a narrow dialog. */
  Footer: styled("Dialog.Footer", "div", styles.footer, "dialog-footer"),
  /** Closes the dialog when pressed. */
  Close: styled("Dialog.Close", Dialog.Close),
};

export { dialogParts as Dialog };
