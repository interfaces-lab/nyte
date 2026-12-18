import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { create, props } from "@stylexjs/stylex";
import { createContext, use } from "react";
import type { ReactElement } from "react";

import { focus } from "./styles/a11y.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { button, control, media, radius, space, target } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text } from "./styles/text.stylex.ts";
import { appearance, motion, role, shadow, strokeWidth, type } from "./styles/vars.stylex.ts";

const lists = create({
  segmented: {
    isolation: "isolate",
    display: "grid",
    gridAutoFlow: { default: "column", '[data-orientation="vertical"]': "row" },
    gridAutoColumns: "1fr",
    alignItems: "center",
    gap: 0,
    padding: space.s0_5,
    backgroundColor: role.bgMutedTranslucent,
  },
  underline: {
    display: "flex",
    flexDirection: { default: "row", '[data-orientation="vertical"]': "column" },
  },
  pill: {
    display: "flex",
    flexDirection: { default: "row", '[data-orientation="vertical"]': "column" },
    alignItems: "center",
    gap: space.s1,
    paddingBlock: space.s0_5,
  },
  plain: {
    display: "flex",
    flexDirection: { default: "row", '[data-orientation="vertical"]': "column" },
    alignItems: "center",
    gap: space.s1,
  },
});

const segmentedListRadius = create({
  sm: { borderRadius: `calc(${button.radiusSm} + 2px)` },
  md: { borderRadius: `calc(${button.radiusMd} + 2px)` },
  lg: { borderRadius: `calc(${button.radiusLg} + 2px)` },
});

const underlineListGap = create({
  sm: { gap: space.s3 },
  md: { gap: space.s4 },
  lg: { gap: space.s5 },
});

const tab = create({
  base: {
    boxSizing: "border-box",
    minWidth: target.min,
    minHeight: target.min,
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
  },
  bare: {
    margin: 0,
    padding: 0,
    borderStyle: "none",
    backgroundColor: "transparent",
    color: "inherit",
    font: "inherit",
    letterSpacing: "inherit",
    textAlign: "start",
  },
});

const segmentedTabSize = create({
  sm: {
    height: control.heightSm,
    paddingInline: button.paddingInlineSm,
    borderRadius: button.radiusSm,
  },
  md: {
    height: control.heightMd,
    paddingInline: button.paddingInlineMd,
    borderRadius: button.radiusMd,
  },
  lg: {
    height: control.heightLg,
    paddingInline: button.paddingInlineLg,
    borderRadius: button.radiusLg,
  },
});

const pillTabSize = create({
  sm: { height: control.heightSm, paddingInline: button.pillPaddingInlineSm },
  md: { height: control.heightMd, paddingInline: button.pillPaddingInlineMd },
  lg: { height: control.heightLg, paddingInline: button.pillPaddingInlineLg },
});

const plainTabSize = create({
  sm: { height: control.heightSm, paddingInline: space.s2 },
  md: { height: control.heightMd, paddingInline: space.s2_5 },
  lg: { height: control.heightLg, paddingInline: space.s3 },
});

const underlineTabSize = create({
  sm: { paddingBlock: `${space.s0_5} ${space.s1_5}` },
  md: { paddingBlock: `${space.s1} ${space.s2}` },
  lg: { paddingBlock: `${space.s1_5} ${space.s2_5}` },
});

const tabs = create({
  segmented: {
    position: "relative",
    zIndex: 1,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s1_5,
    borderStyle: "none",
    backgroundColor: {
      default: "transparent",
      ":hover:not([data-active]):not([data-disabled])": { [media.hover]: role.fillTertiary },
    },
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": { [media.hover]: role.contentPrimary },
      "[data-active]:not([data-disabled])": {
        default: role.contentPrimary,
        [media.forcedColors]: "SelectedItemText",
      },
      "[data-disabled]": role.contentDisabled,
    },
    forcedColorAdjust: { default: null, "[data-active]": "none" },
    fontFamily: type.fontSans,
    fontWeight: type.weightMedium,
    userSelect: "none",
    whiteSpace: "nowrap",
    transitionProperty: "background-color, color",
    transitionDuration: {
      default: motion.durationFast,
      ":active": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  underline: {
    position: "relative",
    zIndex: 1,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s1_5,
    paddingInline: 0,
    borderStyle: "none",
    backgroundColor: "transparent",
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": { [media.hover]: role.contentPrimary },
      "[data-active]:not([data-disabled])": role.contentPrimary,
      "[data-disabled]": role.contentDisabled,
    },
    fontFamily: type.fontSans,
    fontWeight: type.weightMedium,
    userSelect: "none",
    whiteSpace: "nowrap",
    transitionProperty: "color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  pill: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s1_5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: role.strokeQuaternary,
      "[data-active]:not([data-disabled])": {
        default: role.strokeTertiary,
        [media.forcedColors]: "SelectedItemText",
      },
    },
    backgroundColor: {
      default: "transparent",
      ":hover:not([data-active]):not([data-disabled])": { [media.hover]: role.fillTertiary },
      "[data-active]:not([data-disabled])": {
        default: role.fillSecondary,
        [media.forcedColors]: "SelectedItem",
      },
    },
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": { [media.hover]: role.contentPrimary },
      "[data-active]:not([data-disabled])": {
        default: role.contentPrimary,
        [media.forcedColors]: "SelectedItemText",
      },
      "[data-disabled]": role.contentDisabled,
    },
    forcedColorAdjust: { default: null, "[data-active]": "none" },
    fontFamily: type.fontSans,
    fontWeight: type.weightMedium,
    userSelect: "none",
    whiteSpace: "nowrap",
    transitionProperty: "background-color, border-color, color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  plain: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s1_5,
    flexShrink: 0,
    paddingBlock: space.s0_5,
    borderStyle: "none",
    borderRadius: radius.indicator,
    backgroundColor: {
      default: "transparent",
      ":hover:not([data-active]):not([data-disabled])": { [media.hover]: role.fillTertiary },
      "[data-active]:not([data-disabled])": {
        default: role.fillSecondary,
        [media.forcedColors]: "SelectedItem",
      },
    },
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": { [media.hover]: role.contentPrimary },
      "[data-active]:not([data-disabled])": {
        default: role.contentPrimary,
        [media.forcedColors]: "SelectedItemText",
      },
      "[data-disabled]": role.contentDisabled,
    },
    forcedColorAdjust: { default: null, "[data-active]": "none" },
    fontFamily: type.fontSans,
    userSelect: "none",
    whiteSpace: "nowrap",
    transitionProperty: "background-color, color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
});

const indicator = create({
  list: { position: "relative" },
  base: {
    position: "absolute",
    top: 0,
    // oxlint-disable-next-line nyte-design/logical-properties -- Base UI measures --active-tab-left from the list's left edge in every direction
    left: 0,
    zIndex: 0,
    pointerEvents: "none",
    translate: "var(--active-tab-left) var(--active-tab-top)",
    width: "var(--active-tab-width)",
    height: "var(--active-tab-height)",
    transitionProperty: "translate, width, height",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  segmented: {
    backgroundColor: { default: role.bgElevated, [media.forcedColors]: "SelectedItem" },
    boxShadow: {
      default: `${shadow.shadowSm}, inset 0 0 0 ${strokeWidth.hairline} ${role.strokeQuaternary}`,
      [media.forcedColors]: "none",
    },
  },
  underline: {
    "::after": {
      content: '""',
      position: "absolute",
      insetInline: 0,
      insetBlockEnd: 0,
      height: 1.5,
      backgroundColor: {
        default: role.contentPrimary,
        [media.forcedColors]: "SelectedItem",
      },
    },
  },
});

const segmentedIndicatorRadius = create({
  sm: { borderRadius: button.radiusSm },
  md: { borderRadius: button.radiusMd },
  lg: { borderRadius: button.radiusLg },
});

const panelStyles = create({
  base: {
    outlineStyle: "none",
  },
});

/** The looks `Tabs.Root` can give its tabs. */
export type TabsVariant = keyof typeof tabs;

/** The sizes `Tabs.Root` can give its tabs. */
export type TabsSize = "sm" | "md" | "lg";

interface TabsContextValue {
  readonly variant: TabsVariant;
  readonly size: TabsSize;
}

const TabsContext = createContext<TabsContextValue>({ variant: "plain", size: "md" });

function defaultSizeFor(variant: TabsVariant): TabsSize {
  return variant === "segmented" ? "sm" : "md";
}

function TabsRoot({
  variant = "plain",
  size,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<TabsPrimitive.Root.Props> & {
  readonly variant?: TabsVariant;
  readonly size?: TabsSize;
}): ReactElement {
  const resolvedSize = size ?? defaultSizeFor(variant);

  return (
    <TabsContext value={{ variant, size: resolvedSize }}>
      <TabsPrimitive.Root {...rest} {...mergeStyleProps(props(xstyle), className, style)} />
    </TabsContext>
  );
}

function TabsList({
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<TabsPrimitive.List.Props, Restyle<"Tabs.List">>): ReactElement {
  const { variant, size } = use(TabsContext);

  return (
    <TabsPrimitive.List
      activateOnFocus={variant === "segmented"}
      {...rest}
      {...mergeStyleProps(
        props(
          indicator.list,
          lists[variant],
          variant === "segmented" && [segmentedListRadius[size], hairline.ring],
          variant === "underline" && [underlineListGap[size], hairline.blockEnd],
          xstyle,
        ),
        className,
        style,
      )}
    >
      {variant === "segmented" && (
        <TabsPrimitive.Indicator
          data-slot="tabs-indicator"
          {...props(indicator.base, indicator.segmented, segmentedIndicatorRadius[size])}
        />
      )}
      {variant === "underline" && (
        <TabsPrimitive.Indicator
          data-slot="tabs-indicator"
          {...props(indicator.base, indicator.underline)}
        />
      )}
      {children}
    </TabsPrimitive.List>
  );
}

type TabsTabProps =
  | (StyledProps<TabsPrimitive.Tab.Props, Restyle<"Tabs.Tab">> & { readonly variant?: never })
  | (StyledProps<TabsPrimitive.Tab.Props> & {
      readonly variant: "bare";
    });

function sizeStyleFor(variant: TabsVariant, size: TabsSize) {
  switch (variant) {
    case "segmented":
      return segmentedTabSize[size];
    case "underline":
      return underlineTabSize[size];
    case "pill":
      return pillTabSize[size];
    case "plain":
      return plainTabSize[size];
  }
}

function TabsTab({ variant: own, xstyle, className, style, ...rest }: TabsTabProps): ReactElement {
  const { variant, size } = use(TabsContext);

  return (
    <TabsPrimitive.Tab
      {...rest}
      {...mergeStyleProps(
        props(
          own === "bare"
            ? tab.bare
            : [size === "sm" ? text.sm : text.base, tabs[variant], sizeStyleFor(variant, size)],
          tab.base,
          variant === "plain" ? focus.ringInset : focus.ring,
          xstyle,
        ),
        className,
        style,
      )}
    />
  );
}

/** Switches between views that share one place on screen. Set the look once on `Tabs.Root`. */
export const Tabs = {
  /** Holds the active tab and sets the variant and size of every tab inside it. */
  Root: TabsRoot,
  /** Holds the tabs and draws the sliding indicator for segmented and underline tabs. */
  List: TabsList,
  /** One tab. Its `value` names the panel it shows. */
  Tab: TabsTab,
  /** The content shown while the tab with the same `value` is active. */
  Panel: styled("Tabs.Panel", TabsPrimitive.Panel, panelStyles.base),
  /**
   * A box that follows the active tab, for a tab strip you style yourself. Segmented and underline
   * lists already draw one.
   */
  Indicator: styled("Tabs.Indicator", TabsPrimitive.Indicator, indicator.base),
};
