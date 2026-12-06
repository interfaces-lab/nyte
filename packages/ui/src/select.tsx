import { Select as SelectPrimitive } from "@base-ui/react/select";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { menu, row } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { appearance, role } from "./styles/vars.stylex.ts";
import { PickerTrigger } from "./button.tsx";
import type { PickerTriggerProps } from "./button.tsx";
import { Icon } from "./icon.tsx";
import { MENU_COLLISION } from "./menu.tsx";

const styles = create({
  popup: {
    display: "flex",
    flexDirection: "column",
    minWidth: "var(--anchor-width)",
    maxWidth: "min(320px, var(--available-width))",
    maxHeight: "var(--available-height)",
    padding: menu.padding,
    overflowY: "auto",
    overscrollBehavior: "contain",
    borderRadius: menu.radius,
    outline: "none",
    color: role.contentPrimary,
  },
  item: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: menu.itemGap,
    minHeight: row.heightMd,
    paddingBlock: menu.itemPaddingBlock,
    paddingInline: menu.itemPaddingInline,
    borderRadius: menu.itemRadius,
    outlineStyle: { default: "none", "[data-highlighted]": "solid" },
    outlineWidth: 1,
    outlineColor: appearance.focusRing,
    outlineOffset: -1,
    backgroundColor: {
      default: "transparent",
      "[data-highlighted]": role.fillTertiary,
    },
    color: { default: role.contentPrimary, "[data-disabled]": role.contentDisabled },
    cursor: "default",
    userSelect: "none",
  },
  itemText: { minWidth: 0 },
  itemIndicator: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 12,
  },
});

export const Select = SelectPrimitive.Root;

export function SelectTrigger({
  width,
  xstyle,
  className,
  style,
  ...rest
}: Omit<SelectPrimitive.Trigger.Props, "className" | "style" | "render"> &
  Pick<PickerTriggerProps, "width" | "xstyle" | "className" | "style">): ReactElement {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      render={<PickerTrigger width={width} xstyle={xstyle} className={className} style={style} />}
      {...rest}
    />
  );
}

export const SelectValue = SelectPrimitive.Value;

export function SelectContent({
  side = "bottom",
  align = "end",
  sideOffset = 4,
  alignOffset,
  collisionAvoidance = MENU_COLLISION,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SelectPrimitive.Popup.Props, Restyle<"SelectContent">> &
  Pick<
    SelectPrimitive.Positioner.Props,
    "side" | "align" | "sideOffset" | "alignOffset" | "collisionAvoidance"
  >): ReactElement {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        positionMethod="fixed"
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={8}
        collisionAvoidance={collisionAvoidance}
        {...props(floatingSurfaceStyles.positioner)}
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          {...mergeStyleProps(
            props(
              floatingSurfaceStyles.popup,
              styles.popup,
              floatingSurfaceStyles.sideMotion,
              xstyle,
            ),
            className,
            style,
          )}
          {...rest}
        />
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SelectPrimitive.Item.Props, Restyle<"SelectItem">>): ReactElement {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      {...mergeStyleProps(props(text.base, styles.item, xstyle), className, style)}
      {...rest}
    >
      <SelectPrimitive.ItemText {...props(truncate, styles.itemText)}>
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator {...props(styles.itemIndicator)}>
        <Icon name="checkmark" size="2xs" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
