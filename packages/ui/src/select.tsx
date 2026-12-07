import { Select as SelectPrimitive } from "@base-ui/react/select";
import { create, props, when } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { media, menu, row, space } from "./styles/schema.stylex.ts";
import { selectItem, selectTrigger } from "./styles/select.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { intent } from "./surface-theme.ts";
import { motion, role, type } from "./styles/vars.stylex.ts";
import { buttonStyle } from "./button.tsx";
import type { PickerTriggerProps } from "./button.tsx";
import { Icon } from "./icon.tsx";
import { MENU_COLLISION } from "./menu.tsx";

const triggerWidths = create({
  standard: { maxWidth: 180 },
  wide: { maxWidth: "100%" },
});

const styles = create({
  trigger: {
    scale: 1,
    justifyContent: "space-between",
  },
  triggerInvalid: {
    backgroundColor: role.fillTertiary,
    color: { default: role.contentAccent, "[data-disabled]": role.contentDisabled },
    outlineColor: role.strokeAccent,
    "--nyte-hairline-elevation": "none",
  },
  triggerValue: {
    display: "block",
    flex: 1,
    minWidth: 0,
    fontFamily: "inherit",
    textAlign: "start",
    color: {
      default: null,
      [when.ancestor(":is([data-placeholder]):not([data-disabled])", selectTrigger)]:
        role.contentTertiary,
    },
  },
  chevron: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    color: {
      default: role.contentQuaternary,
      [when.ancestor(":hover:not([data-disabled])", selectTrigger)]: {
        [media.hover]: role.contentSecondary,
      },
      [when.ancestor(":is([data-popup-open]):not([data-disabled])", selectTrigger)]:
        role.contentPrimary,
      [when.ancestor(":is([aria-invalid=true]):not([data-disabled])", selectTrigger)]:
        role.contentAccent,
      [when.ancestor("[data-disabled]", selectTrigger)]: role.contentDisabled,
    },
    transform: {
      default: "rotate(0deg)",
      [when.ancestor("[data-popup-open]", selectTrigger)]: "rotate(180deg)",
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    transitionProperty: "transform, color",
    transitionDuration: {
      default: motion.durationSlow,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  popup: {
    display: "flex",
    flexDirection: "column",
    minWidth: "var(--anchor-width)",
    maxWidth: "min(320px, var(--available-width))",
    maxHeight: "min(384px, var(--available-height))",
    padding: 0,
    overflow: "hidden",
    borderRadius: menu.radius,
    outline: "none",
    color: role.contentPrimary,
  },
  anchorWidth: { width: "var(--anchor-width)", minWidth: 0, maxWidth: "var(--anchor-width)" },
  list: {
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    padding: menu.padding,
    overflowY: "auto",
    overscrollBehavior: "contain",
    outline: "none",
  },
  scrollArrow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    paddingBlock: space.s1,
    color: role.contentSecondary,
    cursor: "default",
  },
  scrollUpIcon: { transform: "rotate(180deg)" },
  groupLabel: {
    display: "flex",
    alignItems: "center",
    minHeight: row.heightMd,
    paddingInline: space.s1_5,
    paddingBlock: space.s0_5,
    color: role.contentSecondary,
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
    userSelect: "none",
  },
  separator: {
    flexShrink: 0,
    height: 1,
    marginBlock: space.s1,
    marginInline: `calc(${menu.padding} * -1)`,
    backgroundColor: role.strokeQuaternary,
  },
  separatorInset: { marginInline: space.s2 },
  item: {
    fontWeight: type.weightSemimedium,
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: menu.itemGap,
    minHeight: row.heightMd,
    paddingBlock: menu.itemPaddingBlock,
    paddingInline: menu.itemPaddingInline,
    borderRadius: menu.itemRadius,
    outlineStyle: {
      default: "none",
      "[data-highlighted]:not([data-disabled])": { [media.forcedColors]: "solid" },
    },
    outlineWidth: 1,
    outlineColor: "Highlight",
    outlineOffset: -1,
    backgroundColor: {
      default: "transparent",
      "[data-highlighted]:not([data-disabled])": role.fillTertiary,
    },
    color: { default: role.contentPrimary, "[data-disabled]": role.contentDisabled },
    cursor: "default",
    userSelect: "none",
  },
  itemWithDescription: {
    alignItems: "start",
  },
  itemDanger: {
    color: { default: role.contentSecondary, "[data-disabled]": role.contentDisabled },
  },
  itemBody: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    minWidth: 0,
  },
  itemText: { minWidth: 0 },
  itemDescription: {
    color: {
      default: role.contentSecondary,
      [when.ancestor("[data-disabled]", selectItem)]: role.contentDisabled,
    },
    fontWeight: type.weightRegular,
  },
  itemIndicator: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 12,
    height: type.leadingBase,
  },
});

export type SelectTriggerSize = "sm" | "md" | "lg" | "xl";

export const Select = SelectPrimitive.Root;

export const SelectGroup = SelectPrimitive.Group;

export function SelectTrigger({
  size = "md",
  width = "standard",
  children,
  xstyle,
  className,
  style,
  ...rest
}: Omit<SelectPrimitive.Trigger.Props, "className" | "style" | "render"> &
  Pick<PickerTriggerProps, "width" | "xstyle" | "className" | "style"> & {
    readonly size?: SelectTriggerSize;
  }): ReactElement {
  const invalid = Boolean(rest["aria-invalid"] && rest["aria-invalid"] !== "false");
  const markerClass = props(selectTrigger).className;
  const triggerClassName = [markerClass, className].filter(Boolean).join(" ") || undefined;

  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      {...rest}
      {...buttonStyle("outline", size, {
        iconEnd: "chevron-down",
        tone: invalid ? "danger" : "neutral",
        xstyle: [styles.trigger, triggerWidths[width], invalid && styles.triggerInvalid, xstyle],
        className: triggerClassName,
        style,
      })}
    >
      <span {...props(truncate, styles.triggerValue)}>{children}</span>
      <SelectPrimitive.Icon {...props(styles.chevron)}>
        <Icon name="chevron-down" size={size === "xl" ? "sm" : "xs"} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export const SelectValue = SelectPrimitive.Value;

export function SelectContent({
  side = "bottom",
  align = "end",
  sideOffset = 4,
  alignOffset,
  alignItemWithTrigger,
  collisionAvoidance = MENU_COLLISION,
  matchAnchorWidth = false,
  xstyle,
  className,
  style,
  children,
  ...rest
}: StyledProps<SelectPrimitive.Popup.Props, Restyle<"SelectContent">> &
  Pick<
    SelectPrimitive.Positioner.Props,
    "side" | "align" | "sideOffset" | "alignOffset" | "alignItemWithTrigger" | "collisionAvoidance"
  > & {
    readonly matchAnchorWidth?: boolean;
  }): ReactElement {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        positionMethod="fixed"
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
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
              matchAnchorWidth && styles.anchorWidth,
              floatingSurfaceStyles.sideMotion,
              xstyle,
            ),
            className,
            style,
          )}
          {...rest}
        >
          <SelectPrimitive.ScrollUpArrow
            data-slot="select-scroll-up-arrow"
            {...props(styles.scrollArrow, styles.scrollUpIcon)}
          >
            <Icon name="chevron-down" size="xs" />
          </SelectPrimitive.ScrollUpArrow>
          <SelectPrimitive.List data-slot="select-list" {...props(styles.list)}>
            {children}
          </SelectPrimitive.List>
          <SelectPrimitive.ScrollDownArrow
            data-slot="select-scroll-down-arrow"
            {...props(styles.scrollArrow)}
          >
            <Icon name="chevron-down" size="xs" />
          </SelectPrimitive.ScrollDownArrow>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export function SelectGroupLabel({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SelectPrimitive.GroupLabel.Props, Restyle<"SelectItem">>): ReactElement {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-group-label"
      {...mergeStyleProps(props(styles.groupLabel, xstyle), className, style)}
      {...rest}
    />
  );
}

export function SelectSeparator({
  inset = false,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SelectPrimitive.Separator.Props, Restyle<"SelectItem">> & {
  readonly inset?: boolean;
}): ReactElement {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      {...mergeStyleProps(
        props(styles.separator, inset && styles.separatorInset, xstyle),
        className,
        style,
      )}
      {...rest}
    />
  );
}

export function SelectItem({
  description,
  variant = "default",
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SelectPrimitive.Item.Props, Restyle<"SelectItem">> & {
  readonly description?: ReactNode;
  readonly variant?: "default" | "danger";
}): ReactElement {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      {...mergeStyleProps(
        props(
          variant === "danger" && intent.danger,
          text.base,
          styles.item,
          selectItem,
          description !== undefined && styles.itemWithDescription,
          variant === "danger" && styles.itemDanger,
          xstyle,
        ),
        className,
        style,
      )}
      {...rest}
    >
      {description === undefined ? (
        <SelectPrimitive.ItemText {...props(truncate, styles.itemText)}>
          {children}
        </SelectPrimitive.ItemText>
      ) : (
        <span {...props(styles.itemBody)}>
          <SelectPrimitive.ItemText {...props(truncate, styles.itemText)}>
            {children}
          </SelectPrimitive.ItemText>
          <span {...props(text.sm, styles.itemDescription)}>{description}</span>
        </span>
      )}
      <SelectPrimitive.ItemIndicator {...props(styles.itemIndicator)}>
        <Icon name="checkmark" size="2xs" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
