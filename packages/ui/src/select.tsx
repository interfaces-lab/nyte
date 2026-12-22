import { Select as SelectPrimitive } from "@base-ui/react/select";
import { create, props, when } from "@stylexjs/stylex";
import type { ComponentProps, CSSProperties, ReactElement, ReactNode } from "react";

import { hairline } from "./styles/hairline.stylex.ts";
import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { control, glyph, layer, media, menu, row, space } from "./styles/schema.stylex.ts";
import { selectGroup, selectItem, selectTrigger } from "./styles/select.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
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

const SCROLL_ARROW_HEIGHT = `calc(${glyph.xs} + 2 * ${space.s1})`;
const SCROLL_ARROW_RADIUS = `calc(${menu.radius} - ${strokeWidth.hairline})`;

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
  searchWidth: { width: "min(max(var(--anchor-width), 280px), var(--available-width))" },
  anchorWidth: { width: "var(--anchor-width)", minWidth: 0, maxWidth: "var(--anchor-width)" },
  search: {
    display: "flex",
    alignItems: "center",
    columnGap: menu.itemGap,
    flexShrink: 0,
    height: control.heightXl,
    paddingInlineStart: `calc(${menu.padding} + ${menu.itemPaddingInline})`,
    paddingInlineEnd: menu.padding,
  },
  searchIcon: {
    display: "inline-flex",
    flexShrink: 0,
    width: glyph.sm,
    justifyContent: "center",
    color: role.contentTertiary,
  },
  searchInput: {
    boxSizing: "border-box",
    flex: 1,
    minWidth: 0,
    height: "100%",
    margin: 0,
    padding: 0,
    borderStyle: "none",
    borderRadius: 0,
    outline: "none",
    backgroundColor: "transparent",
    color: role.contentPrimary,
    fontFamily: type.fontSans,
    fontSize: {
      default: type.fontBase,
      "@media (pointer: coarse)": `max(16px, ${type.fontBase})`,
    },
    lineHeight: type.leadingBase,
    "::placeholder": { color: role.contentTertiary },
  },
  searchClear: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: row.heightMd,
    height: row.heightMd,
    margin: 0,
    padding: 0,
    borderStyle: "none",
    borderRadius: menu.itemRadius,
    backgroundColor: "transparent",
    color: {
      default: role.contentTertiary,
      ":hover": { [media.hover]: role.contentSecondary },
    },
    cursor: "default",
  },
  message: {
    flexShrink: 0,
    padding: {
      default: 0,
      ":not(:empty)": `${space.s2_5} calc(${menu.padding} + ${menu.itemPaddingInline})`,
    },
    color: role.contentSecondary,
  },
  list: {
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    padding: menu.padding,
    overflowY: "auto",
    overscrollBehavior: "contain",
    outline: "none",
  },
  listUnderArrows: { scrollPaddingBlock: SCROLL_ARROW_HEIGHT },
  scrollArrow: {
    zIndex: layer.stickyContent,
    insetInline: strokeWidth.hairline,
    height: SCROLL_ARROW_HEIGHT,
    borderEndStartRadius: SCROLL_ARROW_RADIUS,
    borderEndEndRadius: SCROLL_ARROW_RADIUS,
    backgroundColor: role.popupMaterial,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: role.contentSecondary,
    cursor: "default",
  },
  scrollUpArrow: { insetBlockStart: strokeWidth.hairline, transform: "rotate(180deg)" },
  scrollDownArrow: { insetBlockEnd: strokeWidth.hairline },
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
    display: {
      default: null,
      ":first-child": {
        default: null,
        [when.ancestor(":not(:not([hidden]) ~ *)", selectGroup)]: "none",
      },
    },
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

/**
 * Groups related options under a `SelectGroupLabel`. A `SelectSeparator` that starts the group
 * hides while the group is the first one shown, such as when a search filters out the groups above.
 */
export function SelectGroup({
  className,
  style,
  ...rest
}: SelectPrimitive.Group.Props): ReactElement {
  return (
    <SelectPrimitive.Group {...rest} {...mergeStyleProps(props(selectGroup), className, style)} />
  );
}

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

/**
 * Makes the `Select` inside it searchable. Put a `SelectSearch` in the `search` slot of its
 * `SelectContent`. Base UI marks filtering as a preview, so its behaviour may change.
 */
export function SelectFilterProvider({
  autoHighlight = true,
  ...rest
}: SelectPrimitive.FilterProvider.Props): ReactElement {
  return <SelectPrimitive.FilterProvider autoHighlight={autoHighlight} {...rest} />;
}

/**
 * Matches text against a query the way a `SelectFilterProvider` does, ignoring case, accents and
 * punctuation in the user's locale. Use it to filter the items yourself with `filter={null}`.
 */
export const useSelectFilter = SelectPrimitive.useFilter;

/**
 * The popup that holds a select's options, with scroll arrows when they don't fit. With a
 * `search`, the options scroll with a scrollbar under the search field instead.
 */
export function SelectContent({
  side = "bottom",
  align = "start",
  sideOffset = 4,
  alignOffset,
  alignItemWithTrigger,
  collisionAvoidance = MENU_COLLISION,
  matchAnchorWidth = false,
  search,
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
    /**
     * What sits above the options and stays put while they scroll: a `SelectSearch`, then any
     * `SelectStatus` or `SelectEmpty`. Needs a `SelectFilterProvider` around the `Select`.
     */
    readonly search?: ReactNode;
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
              search !== undefined && styles.searchWidth,
              matchAnchorWidth && styles.anchorWidth,
              floatingMotion.side,
              xstyle,
            ),
            className,
            style,
          )}
          {...rest}
        >
          {search}
          {search === undefined && (
            <SelectPrimitive.ScrollUpArrow
              data-slot="select-scroll-up-arrow"
              {...props(styles.scrollArrow, styles.scrollUpArrow)}
            >
              <Icon name="chevron-down" size="xs" />
            </SelectPrimitive.ScrollUpArrow>
          )}
          <SelectPrimitive.List
            data-slot="select-list"
            {...props(styles.list, search === undefined && styles.listUnderArrows)}
          >
            {children}
          </SelectPrimitive.List>
          {search === undefined && (
            <SelectPrimitive.ScrollDownArrow
              data-slot="select-scroll-down-arrow"
              {...props(styles.scrollArrow, styles.scrollDownArrow)}
            >
              <Icon name="chevron-down" size="xs" />
            </SelectPrimitive.ScrollDownArrow>
          )}
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

/**
 * The search field at the top of a filterable select, with a button that clears it once it has
 * text. Pass it to the `search` slot of `SelectContent`.
 */
export function SelectSearch({
  xstyle,
  className,
  style,
  ...rest
}: Omit<SelectPrimitive.Input.Props, "className" | "style" | "render"> & {
  readonly "aria-label": string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"SelectSearch">;
}): ReactElement {
  return (
    <div
      data-slot="select-search"
      {...mergeStyleProps(props(styles.search, hairline.blockEnd, xstyle), className, style)}
    >
      <span aria-hidden="true" {...props(styles.searchIcon)}>
        <Icon name="search" size="sm" />
      </span>
      <SelectPrimitive.Input
        data-slot="select-search-input"
        {...props(styles.searchInput)}
        {...rest}
      />
      <SelectPrimitive.Clear data-slot="select-search-clear" {...props(styles.searchClear)}>
        <Icon name="close" size="xs" />
      </SelectPrimitive.Clear>
    </div>
  );
}

/**
 * The message a filterable select shows in place of its options when nothing matches the search.
 */
export const SelectEmpty = styled(
  "SelectEmpty",
  SelectPrimitive.Empty,
  [text.sm, styles.message],
  "select-empty",
);

/**
 * A message about the options themselves, such as a loading notice, announced to screen readers
 * when it changes. It takes no space while it's empty.
 */
export function SelectStatus({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<ComponentProps<"div">, Restyle<"SelectStatus">>): ReactElement {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-slot="select-status"
      {...rest}
      {...mergeStyleProps(props(text.sm, styles.message, xstyle), className, style)}
    />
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
