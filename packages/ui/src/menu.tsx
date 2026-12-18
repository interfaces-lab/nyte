import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { create, defaultMarker, props, when } from "@stylexjs/stylex";
import { controlRoot } from "./styles/control.stylex.ts";
import { createContext, use } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { focus } from "./styles/a11y.stylex.ts";

import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import {
  glyph,
  layer,
  media,
  menu,
  radius,
  row,
  space,
  switchControl,
} from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StateStyledProps, StyledProps, XStyle } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { intent } from "./surface-theme.ts";
import { motion, role, shadow, strokeWidth, type } from "./styles/vars.stylex.ts";
import { truncate } from "./styles/text.stylex.ts";
import { Icon } from "./icon.tsx";
import type { IconName } from "./icon.tsx";

/**
 * Flips a menu popup to the other side and slides it along the edge when it runs out of room. Pass
 * it to other popups that should move like a menu.
 */
export const MENU_COLLISION: NonNullable<MenuPrimitive.Positioner.Props["collisionAvoidance"]> = {
  side: "flip",
  align: "shift",
  fallbackAxisSide: "none",
};

const THUMB_TRAVEL = `calc(${switchControl.widthMd} - ${switchControl.knobMd} - ${switchControl.paddingMd} * 2)`;

const styles = create({
  positioner: {
    visibility: {
      default: "visible",
      "[data-anchor-hidden]:not(:has(input:focus))": "hidden",
    },
  },
  submenuPositioner: { zIndex: layer.submenu },
  popup: {
    display: "flex",
    flexDirection: "column",
    minWidth: `min(max(${menu.width}, var(--anchor-width)), var(--available-width))`,
    maxWidth: `min(max(320px, var(--anchor-width)), var(--available-width))`,
    maxHeight: "var(--available-height)",
    padding: menu.padding,
    borderRadius: menu.radius,
    outline: "none",
    color: role.contentPrimary,
    overflowX: "hidden",
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  anchorWidth: { width: "var(--anchor-width)", minWidth: 0, maxWidth: "none" },
  submenuPopupMotion: {
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    transform: "none",
    transitionProperty: "opacity",
    transitionDuration: {
      default: "0ms",
      "[data-ending-style]": motion.durationInstant,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  item: {
    fontWeight: type.weightSemimedium,
    display: "grid",
    gridTemplateColumns: `${glyph.sm} minmax(0, 1fr) fit-content(50%)`,
    alignItems: "start",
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
      "[data-highlighted]:not([data-disabled])": role.fillSecondary,
    },
    color: { default: role.contentPrimary, "[data-disabled]": role.contentDisabled },
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    letterSpacing: type.letterBase,
    cursor: "default",
    userSelect: "none",
  },
  icon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: glyph.sm,
    height: type.leadingBase,
  },
  label: { minWidth: 0, lineHeight: type.leadingBase },
  link: { textDecoration: "none" },
  meta: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "flex-end",
    minWidth: menu.metaMinWidth,
    minHeight: type.leadingBase,
    gap: space.s1,
    color: {
      default: role.contentSecondary,
      [when.ancestor("[data-disabled]")]: role.contentDisabled,
    },
    fontSize: type.fontSm,
    lineHeight: type.leadingBase,
    whiteSpace: "nowrap",
  },
  metaText: { minWidth: 0 },
  indicator: { display: "flex" },
  input: {
    boxSizing: "border-box",
    flex: 1,
    minWidth: 0,
    height: row.heightMd,
    margin: 0,
    padding: 0,
    borderStyle: "none",
    borderRadius: 0,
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
  list: {
    display: "flex",
    flexDirection: "column",
    flex: "1 1 auto",
    minHeight: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
    outline: "none",
  },
  body: { minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" },
  footer: { flexShrink: 0 },
  separator: {
    height: strokeWidth.hairline,
    marginBlock: space.s1,
    marginInline: `calc(${menu.padding} * -1)`,
    backgroundColor: role.strokeQuaternary,
  },
  separatorInset: { marginBlock: space.s1, marginInline: space.s2 },
  groupLabel: {
    display: "block",
    paddingInline: menu.itemPaddingInline,
    paddingBlockStart: space.s1,
    paddingBlockEnd: space.s0_5,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    fontWeight: type.weightSemibold,
    lineHeight: type.leadingSm,
    letterSpacing: type.letterBase,
    userSelect: "none",
  },
  groupLabelInset: {
    paddingInlineStart: `calc(${menu.itemPaddingInline} + ${glyph.sm} + ${menu.itemGap})`,
  },
  submenuTriggerOpen: {
    backgroundColor: {
      default: "transparent",
      "[data-highlighted]:not([data-disabled])": role.fillSecondary,
      "[data-popup-open]": role.fillSecondary,
    },
  },
  submenuValue: {
    maxWidth: 112,
    color: {
      default: role.contentSecondary,
      [when.ancestor("[data-disabled]")]: role.contentDisabled,
    },
  },
  switchTrack: {
    boxSizing: "border-box",
    display: "inline-flex",
    alignItems: "center",
    width: switchControl.widthMd,
    height: switchControl.heightMd,
    padding: switchControl.paddingMd,
    borderRadius: radius.pill,
    backgroundColor: { default: role.bgControl, "[data-checked]": role.bgControlSelected },
    "::after": {
      content: '""',
      width: switchControl.knobMd,
      height: switchControl.knobMd,
      borderRadius: radius.pill,
      backgroundColor: role.contentOnControl,
      boxShadow: shadow.shadowSm,
      transform: {
        default: "translateX(0)",
        "[data-checked]": {
          default: `translateX(${THUMB_TRAVEL})`,
          ":dir(rtl)": `translateX(calc(${THUMB_TRAVEL} * -1))`,
        },
      },
    },
  },
});

const itemVariants = create({
  default: {},
  danger: {
    color: { default: role.contentSecondary, "[data-disabled]": role.contentDisabled },
  },
  quiet: {
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": { [media.hover]: role.contentPrimary },
      "[data-highlighted]": role.contentPrimary,
      "[data-disabled]": role.contentDisabled,
    },
  },
});

const itemLayouts = create({
  menu: {},
  plain: { gridTemplateColumns: "minmax(0, 1fr) fit-content(50%)" },
  action: {
    gridTemplateColumns: "auto",
    alignItems: "center",
    justifyContent: "center",
    minWidth: row.heightMd,
    paddingInline: space.s1_5,
    paddingBlock: space.s0_5,
    borderRadius: radius.control,
    color: {
      default: role.contentSecondary,
      "[data-highlighted]": role.contentPrimary,
    },
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
  },
});

interface ItemBody {
  readonly icon?: IconName;
  readonly leading?: ReactNode;
  readonly meta?: ReactNode;
  readonly layout?: keyof typeof itemLayouts;
}

type ItemProps<Props> = StyledProps<Props, Restyle<"MenuItem">> & ItemBody;

function item<Rest, State>(
  {
    layout = "menu",
    icon,
    leading,
    meta,
    xstyle,
    className,
    style,
    children,
    ...rest
  }: Rest &
    ItemBody &
    StateStyledProps<State> & { readonly xstyle?: XStyle; readonly children?: ReactNode },
  variant: keyof typeof itemVariants = "default",
  own?: XStyle,
) {
  return {
    ...rest,
    ...mergeStyleProps(
      props(
        variant === "danger" && intent.danger,
        styles.item,
        controlRoot,
        defaultMarker(),
        itemVariants[variant],
        itemLayouts[layout],
        own,
        xstyle,
      ),
      className,
      style,
    ),
    children: (
      <>
        {layout === "menu" && (
          <span aria-hidden="true" {...props(styles.icon)}>
            {leading ?? (icon !== undefined && <Icon name={icon} size="sm" />)}
          </span>
        )}
        <span {...props(truncate, styles.label)}>{children}</span>
        {meta !== undefined && <span {...props(styles.meta)}>{metaContent(meta)}</span>}
      </>
    ),
  };
}

function metaContent(meta: ReactNode): ReactNode {
  if (typeof meta !== "string" && typeof meta !== "number") return meta;
  return <span {...props(truncate, styles.metaText)}>{meta}</span>;
}

const checkmark = <Icon name="checkmark" size="2xs" />;

/** Holds a menu's open state. Put a `MenuTrigger` and a `MenuContent` inside it. */
export const Menu = MenuPrimitive.Root;

/** Opens the menu. Pass a `Button` through `render`. */
export const MenuTrigger = MenuPrimitive.Trigger;

/** Groups related menu items, optionally under a `MenuGroupLabel`. */
export const MenuGroup = MenuPrimitive.Group;

/** Holds a set of `MenuRadioItem`s where only one can be chosen. */
export const MenuRadioGroup = MenuPrimitive.RadioGroup;

/** Holds a submenu. Put a `MenuSubTrigger` and a `MenuSubContent` inside it. */
export const MenuSub = MenuPrimitive.SubmenuRoot;

/** Makes the `Menu` or `MenuSub` inside it searchable with a `MenuInput`. */
export const MenuFilterProvider = MenuPrimitive.FilterProvider;

/** The search field of a menu wrapped in `MenuFilterProvider`. */
export const MenuInput = styled(
  "MenuInput",
  MenuPrimitive.Input,
  [styles.input, focus.ringInset],
  "menu-input",
);

/** Holds the items of a searchable menu, below its `MenuInput`. */
export const MenuList = styled("MenuList", MenuPrimitive.List, styles.list, "menu-list");

/** Props of a menu popup, with the options for where it sits against its trigger. */
export type MenuContentProps = StyledProps<MenuPrimitive.Popup.Props, Restyle<"MenuContent">> &
  Pick<
    MenuPrimitive.Positioner.Props,
    | "side"
    | "align"
    | "sideOffset"
    | "alignOffset"
    | "anchor"
    | "collisionAvoidance"
    | "collisionPadding"
  >;

const MenuSubSideContext = createContext<MenuPrimitive.Positioner.Props["side"]>(undefined);

function renderSubPositioner(
  positionerProps: ComponentProps<"div">,
  state: MenuPrimitive.Positioner.State,
): ReactElement {
  return (
    <div {...positionerProps}>
      <MenuSubSideContext value={state.side}>{positionerProps.children}</MenuSubSideContext>
    </div>
  );
}

/**
 * The positioned popup that `MenuContent`, `MenuSubContent` and `ContextMenuContent` build on. Use
 * one of those instead.
 */
export function MenuLayer({
  submenu = false,
  motion = "side",
  side,
  align,
  sideOffset,
  alignOffset,
  anchor,
  collisionAvoidance,
  collisionPadding = 8,
  xstyle,
  className,
  style,
  ...rest
}: Omit<MenuContentProps, "xstyle"> & {
  readonly submenu?: boolean;
  readonly motion?: "side" | "scale";
  readonly xstyle?: XStyle;
}): ReactElement {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        positionMethod="fixed"
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionAvoidance={collisionAvoidance}
        collisionPadding={collisionPadding}
        render={submenu ? renderSubPositioner : undefined}
        {...props(
          floatingSurfaceStyles.positioner,
          styles.positioner,
          submenu && styles.submenuPositioner,
        )}
      >
        <MenuPrimitive.Popup
          {...rest}
          {...mergeStyleProps(
            props(
              floatingSurfaceStyles.popup,
              styles.popup,
              submenu
                ? styles.submenuPopupMotion
                : motion === "scale"
                  ? floatingMotion.scale
                  : floatingMotion.side,
              xstyle,
            ),
            className,
            style,
          )}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

/** The popup that holds a menu's items, with an optional footer pinned below them. */
export function MenuContent({
  side = "bottom",
  align = "start",
  sideOffset = 4,
  collisionAvoidance = MENU_COLLISION,
  matchAnchorWidth,
  footer,
  xstyle,
  children,
  ...rest
}: MenuContentProps & {
  readonly matchAnchorWidth?: boolean;
  readonly footer?: ReactNode;
}): ReactElement {
  return (
    <MenuLayer
      data-slot="menu-content"
      side={side}
      align={align}
      sideOffset={sideOffset}
      collisionAvoidance={collisionAvoidance}
      xstyle={[matchAnchorWidth === true && styles.anchorWidth, xstyle]}
      {...rest}
    >
      {footer === undefined ? (
        children
      ) : (
        <>
          <div {...props(styles.body)}>{children}</div>
          <div {...props(styles.footer)}>
            <MenuSeparator />
            {footer}
          </div>
        </>
      )}
    </MenuLayer>
  );
}

/** The popup of a submenu, opened beside its `MenuSubTrigger`. */
export function MenuSubContent({
  side,
  sideOffset = 6,
  align,
  alignOffset,
  ...rest
}: MenuContentProps): ReactElement {
  const parentSide = use(MenuSubSideContext);

  return (
    <MenuLayer
      submenu
      data-slot="menu-sub-content"
      side={side ?? parentSide}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset ?? (align === "center" ? 0 : -4)}
      {...rest}
    />
  );
}

/** A menu item that runs an action when chosen. */
export function MenuItem({
  variant,
  ...rest
}: ItemProps<MenuPrimitive.Item.Props> & {
  readonly variant?: keyof typeof itemVariants;
}): ReactElement {
  return <MenuPrimitive.Item data-slot="menu-item" {...item(rest, variant)} />;
}

/** A menu item that renders a link to another page. */
export function MenuLinkItem(rest: ItemProps<MenuPrimitive.LinkItem.Props>): ReactElement {
  return (
    <MenuPrimitive.LinkItem data-slot="menu-link-item" {...item(rest, "default", styles.link)} />
  );
}

/** One choice in a `MenuRadioGroup`, with a checkmark when chosen. */
export function MenuRadioItem({
  closeOnClick = true,
  meta,
  ...rest
}: ItemProps<MenuPrimitive.RadioItem.Props>): ReactElement {
  return (
    <MenuPrimitive.RadioItem
      data-slot="menu-radio-item"
      closeOnClick={closeOnClick}
      {...item({
        ...rest,
        meta: (
          <>
            {metaContent(meta)}
            <MenuPrimitive.RadioItemIndicator {...props(styles.indicator)}>
              {checkmark}
            </MenuPrimitive.RadioItemIndicator>
          </>
        ),
      })}
    />
  );
}

/** A menu item that turns a setting on or off, with a checkmark when on. */
export function MenuCheckboxItem({
  meta,
  ...rest
}: ItemProps<MenuPrimitive.CheckboxItem.Props>): ReactElement {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="menu-checkbox-item"
      {...item({
        ...rest,
        meta: (
          <>
            {metaContent(meta)}
            <MenuPrimitive.CheckboxItemIndicator {...props(styles.indicator)}>
              {checkmark}
            </MenuPrimitive.CheckboxItemIndicator>
          </>
        ),
      })}
    />
  );
}

/** A checkbox menu item drawn with a switch, for a setting that takes effect right away. */
export function MenuSwitchItem(
  rest: Omit<ItemProps<MenuPrimitive.CheckboxItem.Props>, "meta">,
): ReactElement {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="menu-switch-item"
      {...item({
        ...rest,
        meta: (
          <MenuPrimitive.CheckboxItemIndicator
            keepMounted
            {...props(intent.primary, styles.switchTrack)}
          />
        ),
      })}
    />
  );
}

/** A menu item that opens a submenu and can show the submenu's current choice. */
export function MenuSubTrigger({
  value,
  meta,
  ...rest
}: ItemProps<MenuPrimitive.SubmenuTrigger.Props> & {
  readonly value?: ReactNode;
}): ReactElement {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="menu-sub-trigger"
      {...item(
        {
          ...rest,
          meta: meta ?? (
            <>
              {value !== undefined && (
                <span {...props(truncate, styles.submenuValue)}>{value}</span>
              )}
              <Icon name="chevron-right" size="2xs" />
            </>
          ),
        },
        "default",
        styles.submenuTriggerOpen,
      )}
    />
  );
}

/** A line between groups of menu items. */
export function MenuSeparator({
  inset = false,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<MenuPrimitive.Separator.Props, Restyle<"MenuSeparator">> & {
  readonly inset?: boolean;
}): ReactElement {
  return (
    <MenuPrimitive.Separator
      data-slot="menu-separator"
      {...mergeStyleProps(
        props(styles.separator, inset && styles.separatorInset, xstyle),
        className,
        style,
      )}
      {...rest}
    />
  );
}

/** A small heading that names a `MenuGroup`. */
export function MenuGroupLabel({
  inset = false,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<MenuPrimitive.GroupLabel.Props, Restyle<"MenuGroupLabel">> & {
  readonly inset?: boolean;
}): ReactElement {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="menu-group-label"
      {...mergeStyleProps(
        props(styles.groupLabel, inset && styles.groupLabelInset, xstyle),
        className,
        style,
      )}
      {...rest}
    />
  );
}
