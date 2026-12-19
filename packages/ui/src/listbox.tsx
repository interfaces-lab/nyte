import { ListboxPreview as ListboxPrimitive } from "@base-ui/react/listbox";
import { create, props, when } from "@stylexjs/stylex";
import { useId } from "react";
import type { ReactElement, ReactNode } from "react";

import { Icon } from "./icon.tsx";
import { glyph, media, menu, row, space } from "./styles/schema.stylex.ts";
import { listboxItem } from "./styles/listbox.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { Restyle } from "./styles/contracts.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { appearance, motion, role, shadow, strokeWidth, type } from "./styles/vars.stylex.ts";

const KEYBOARD_FOCUSED = ":is(:focus-visible, :has(:focus-visible)):not([data-disabled])";

const styles = create({
  label: {
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
    cursor: "default",
  },
  list: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: { default: "column", "[data-orientation=horizontal]": "row" },
    minWidth: 0,
    maxHeight: menu.maxHeight,
    padding: menu.padding,
    overflow: "auto",
    overscrollBehavior: "contain",
    borderWidth: strokeWidth.hairline,
    borderStyle: "solid",
    borderColor: {
      default: role.strokeTertiary,
      [KEYBOARD_FOCUSED]: appearance.focusRing,
      "[data-disabled]": "transparent",
    },
    borderRadius: `calc(${menu.itemRadius} + ${menu.padding} + ${strokeWidth.hairline})`,
    backgroundColor: { default: role.bgElevated, "[data-disabled]": role.fillTertiary },
    boxShadow: {
      default: shadow.shadowSm,
      [KEYBOARD_FOCUSED]: `0 0 0 1px ${appearance.focusRing}, ${shadow.shadowSm}`,
      "[data-disabled]": "none",
    },
    outlineStyle: { default: "none", [KEYBOARD_FOCUSED]: "solid" },
    outlineWidth: 1,
    outlineColor: "transparent",
    outlineOffset: 0,
    color: role.contentPrimary,
    transitionProperty: "border-color, box-shadow",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  group: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    paddingBlockStart: { default: 0, ":not(:first-child)": space.s2 },
  },
  groupLabel: {
    display: "block",
    paddingInline: menu.itemPaddingInline,
    paddingBlockStart: space.s1,
    paddingBlockEnd: space.s0_5,
    color: role.contentTertiary,
    fontWeight: type.weightSemibold,
    userSelect: "none",
  },
  item: {
    fontWeight: type.weightSemimedium,
    display: "grid",
    gridTemplateColumns: `${glyph.sm} minmax(0, 1fr)`,
    alignItems: "start",
    flexShrink: 0,
    columnGap: menu.itemGap,
    minHeight: row.heightMd,
    paddingBlock: menu.itemPaddingBlock,
    paddingInlineStart: menu.itemPaddingInline,
    paddingInlineEnd: space.s2,
    scrollMarginBlock: menu.padding,
    borderRadius: menu.itemRadius,
    outlineStyle: {
      default: "none",
      "[data-highlighted]": { [media.forcedColors]: "solid" },
    },
    outlineWidth: 1,
    outlineColor: "Highlight",
    outlineOffset: -1,
    backgroundColor: {
      default: "transparent",
      ":hover:not([data-disabled]):not([data-highlighted])": { [media.hover]: role.fillTertiary },
      "[data-highlighted]": role.fillSecondary,
    },
    color: { default: role.contentPrimary, "[data-disabled]": role.contentDisabled },
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
    userSelect: "none",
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
      [when.ancestor("[data-disabled]", listboxItem)]: role.contentDisabled,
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

/**
 * Holds a listbox's chosen value. It draws nothing itself: put a `ListboxLabel` and a `ListboxList`
 * inside it. Set `multiple` to let people choose more than one item.
 */
export const Listbox = ListboxPrimitive.Root;

/** A visible name for the list. Clicking it moves focus into the list. */
export const ListboxLabel = styled(
  "ListboxLabel",
  ListboxPrimitive.Label,
  [text.base, styles.label],
  "listbox-label",
);

/**
 * The framed list that holds the items. It scrolls when they don't fit, and draws a focus ring while
 * an item in it has keyboard focus.
 */
export function ListboxList({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<ListboxPrimitive.List.Props, Restyle<"ListboxList">>): ReactElement {
  return (
    <ListboxPrimitive.List
      data-slot="listbox-list"
      {...mergeStyleProps(props(styles.list, xstyle), className, style)}
      {...rest}
    />
  );
}

/** Groups related items under a `ListboxGroupLabel`. */
export const ListboxGroup = styled(
  "ListboxGroup",
  ListboxPrimitive.Group,
  styles.group,
  "listbox-group",
);

/** A small heading that names a `ListboxGroup`. */
export const ListboxGroupLabel = styled(
  "ListboxGroupLabel",
  ListboxPrimitive.GroupLabel,
  [text.sm, styles.groupLabel],
  "listbox-group-label",
);

/** One option in a listbox, with a checkmark when chosen and an optional description. */
export function ListboxItem({
  description,
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<ListboxPrimitive.Item.Props, Restyle<"ListboxItem">> & {
  /** A second line under the label that explains the option. Screen readers read it after the label. */
  readonly description?: ReactNode;
}): ReactElement {
  const id = useId();
  const labelId = `${id}-label`;
  const descriptionId = `${id}-description`;
  const described = description !== undefined;

  return (
    <ListboxPrimitive.Item
      data-slot="listbox-item"
      aria-labelledby={described ? labelId : undefined}
      aria-describedby={described ? descriptionId : undefined}
      {...mergeStyleProps(props(text.base, styles.item, listboxItem, xstyle), className, style)}
      {...rest}
    >
      <span {...props(styles.itemIndicatorSlot)}>
        <ListboxPrimitive.ItemIndicator {...props(styles.itemIndicator)}>
          <Icon name="checkmark" size="sm" />
        </ListboxPrimitive.ItemIndicator>
      </span>
      {described ? (
        <span {...props(styles.itemBody)}>
          <span id={labelId} {...props(truncate, styles.itemText)}>
            {children}
          </span>
          <span id={descriptionId} {...props(text.sm, styles.itemDescription)}>
            {description}
          </span>
        </span>
      ) : (
        <span {...props(truncate, styles.itemText)}>{children}</span>
      )}
    </ListboxPrimitive.Item>
  );
}
