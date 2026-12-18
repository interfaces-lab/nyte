import { button, media, row, space } from "./styles/schema.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { NumberField as NumberFieldPrimitive } from "@base-ui/react/number-field";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { appearance, role, shadow, type } from "./styles/vars.stylex.ts";

const styles = create({
  group: {
    position: "relative",
    display: "grid",
    gridTemplateColumns: `${row.heightMd} minmax(0, 1fr) ${row.heightMd}`,
    boxSizing: "border-box",
    width: `calc(2 * ${row.heightMd} + 2 * ${space.s6})`,
    minHeight: row.heightMd,
    overflow: "clip",
    borderRadius: button.radiusMd,
    backgroundColor: { default: role.bgElevated, "[data-disabled]": role.fillTertiary },
    "--nyte-hairline-elevation": {
      default: null,
      ":not([data-disabled])": shadow.shadowSm,
    },
    outlineStyle: { default: "none", ":focus-within": "solid" },
    outlineWidth: 1,
    outlineColor: appearance.focusRing,
    outlineOffset: 0,
  },
  button: {
    display: "grid",
    placeItems: "center",
    padding: 0,
    borderStyle: "none",
    outlineStyle: "none",
    backgroundColor: "transparent",
    backgroundImage: {
      default: "none",
      ":hover:not([data-disabled])": {
        [media.hover]: role.layerHover,
      },
      ":active:not([data-disabled])": role.layerPressed,
    },
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": {
        [media.hover]: role.contentPrimary,
      },
      "[data-disabled]": role.contentDisabled,
    },
    fontSize: type.fontLg,
    lineHeight: type.leadingBase,
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
  },
  value: {
    width: "100%",
    minWidth: 0,
    padding: 0,
    borderStyle: "none",
    borderRadius: 0,
    outlineStyle: "none",
    backgroundColor: "transparent",
    color: { default: role.contentSecondary, "[data-disabled]": role.contentDisabled },
    fontFamily: "inherit",
    fontSize: {
      default: type.fontBase,
      "@media (pointer: coarse)": `max(16px, ${type.fontBase})`,
    },
    lineHeight: type.leadingBase,
    fontWeight: type.weightMedium,
    fontVariantNumeric: "tabular-nums",
    textAlign: "center",
    "::selection": {
      backgroundColor: role.fillPrimary,
      color: role.contentSecondary,
    },
  },
});

/** Holds a number and its limits. Put a `NumberFieldGroup` inside it. */
export const NumberField = NumberFieldPrimitive.Root;

/** The frame that joins the decrement button, the value and the increment button. */
export const NumberFieldGroup = styled(
  "NumberFieldGroup",
  NumberFieldPrimitive.Group,
  [styles.group, hairline.controlRing],
  "number-field-group",
);

/** The editable value, centred in tabular figures. It needs an `aria-label` or a linked label. */
export const NumberFieldInput = styled(
  "NumberFieldInput",
  NumberFieldPrimitive.Input,
  [styles.value, hairline.inlineStart],
  "number-field-input",
);

/** Steps the value down. It shows a minus sign unless given children. */
export function NumberFieldDecrement({
  children = "−",
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<
  NumberFieldPrimitive.Decrement.Props,
  Restyle<"NumberFieldDecrement">
>): ReactElement {
  return (
    <NumberFieldPrimitive.Decrement
      data-slot="number-field-decrement"
      {...mergeStyleProps(props(styles.button, xstyle), className, style)}
      {...rest}
    >
      {children}
    </NumberFieldPrimitive.Decrement>
  );
}

/** Steps the value up. It shows a plus sign unless given children. */
export function NumberFieldIncrement({
  children = "+",
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<
  NumberFieldPrimitive.Increment.Props,
  Restyle<"NumberFieldIncrement">
>): ReactElement {
  return (
    <NumberFieldPrimitive.Increment
      data-slot="number-field-increment"
      {...mergeStyleProps(props(styles.button, hairline.inlineStart, xstyle), className, style)}
      {...rest}
    >
      {children}
    </NumberFieldPrimitive.Increment>
  );
}
