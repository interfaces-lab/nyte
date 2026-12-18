import { Select as SelectPrimitive } from "@base-ui/react/select";
import { create, props, when } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { glyph, media, menu, row, space } from "./styles/schema.stylex.ts";
import { selectItem, selectTrigger } from "./styles/select.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { intent } from "./surface-theme.ts";
import { motion, role, strokeWidth, type } from "./styles/vars.stylex.ts";
import { buttonStyle } from "./button.tsx";
import type { PickerTriggerProps } from "./button.tsx";
import { Icon } from "./icon.tsx";
import { titleWhenCut } from "./overflow-title.ts";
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
      default: role.contentTertiary,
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
    display: "block",
    paddingInline: menu.itemPaddingInline,
    paddingBlockStart: space.s1,
    paddingBlockEnd: space.s0_5,
    color: role.contentTertiary,
    fontWeight: type.weightSemibold,
    userSelect: "none",
  },
  separator: {
    flexShrink: 0,
    height: strokeWidth.hairline,
    marginBlock: space.s1,
    backgroundColor: role.strokeQuaternary,
  },
  separatorInset: {
    marginInline: `calc(${menu.itemPaddingInline} + ${glyph.sm} + ${menu.itemGap})`,
  },
  item: {
    fontWeight: type.weightSemimedium,
    display: "grid",
    gridTemplateColumns: `${glyph.sm} minmax(0, 1fr)`,
    alignItems: "start",
    columnGap: menu.itemGap,
    minHeight: row.heightMd,
    paddingBlock: menu.itemPaddingBlock,
    paddingInlineStart: menu.itemPaddingInline,
    paddingInlineEnd: space.s2,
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
      "[data-highlighted]:not([data-disabled])": role.fillSecondary,
    },
    color: { default: role.contentPrimary, "[data-disabled]": role.contentDisabled },
    cursor: "default",
    userSelect: "none",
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
  itemIndicatorSlot: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: glyph.sm,
    height: type.leadingBase,
  },
  itemIndicator: { display: "flex" },
});

/** The heights a `SelectTrigger` comes in, matching the button sizes of the same name. */
export type SelectTriggerSize = "sm" | "md" | "lg" | "xl";

/**
 * Holds a select's chosen value and open state. Put a `SelectTrigger` and a `SelectContent` inside
 * it.
 */
export const Select = SelectPrimitive.Root;

/** Groups related options under a `SelectGroupLabel`. */
export const SelectGroup = SelectPrimitive.Group;

/**
 * An outlined button that shows the chosen value and opens the list. Put a `SelectValue` inside it.
 */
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
      <span onPointerEnter={titleWhenCut} {...props(truncate, styles.triggerValue)}>
        {children}
      </span>
      <SelectPrimitive.Icon {...props(styles.chevron)}>
        <Icon name="chevron-down" size={size === "xl" ? "sm" : "xs"} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

/** Shows the chosen option's label, or a placeholder, inside a `SelectTrigger`. */
export const SelectValue = SelectPrimitive.Value;

/** The popup that holds a select's options, with scroll arrows when they don't fit. */
export function SelectContent({
  side = "bottom",
  align = "start",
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
              floatingMotion.side,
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

/** A small heading that names a `SelectGroup`. */
export function SelectGroupLabel({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SelectPrimitive.GroupLabel.Props, Restyle<"SelectItem">>): ReactElement {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-group-label"
      {...mergeStyleProps(props(text.sm, styles.groupLabel, xstyle), className, style)}
      {...rest}
    />
  );
}

/** A line between groups of options. */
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

/** One option in a select, with an optional description under its label. */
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
  const label = (
    <SelectPrimitive.ItemText {...props(truncate, styles.itemText)}>
      {children}
    </SelectPrimitive.ItemText>
  );

  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      {...mergeStyleProps(
        props(
          variant === "danger" && intent.danger,
          text.base,
          styles.item,
          selectItem,
          variant === "danger" && styles.itemDanger,
          xstyle,
        ),
        className,
        style,
      )}
      {...rest}
    >
      <span {...props(styles.itemIndicatorSlot)}>
        <SelectPrimitive.ItemIndicator {...props(styles.itemIndicator)}>
          <Icon name="checkmark" size="sm" />
        </SelectPrimitive.ItemIndicator>
      </span>
      {description === undefined ? (
        label
      ) : (
        <span {...props(styles.itemBody)}>
          {label}
          <span {...props(text.sm, styles.itemDescription)}>{description}</span>
        </span>
      )}
    </SelectPrimitive.Item>
  );
}
