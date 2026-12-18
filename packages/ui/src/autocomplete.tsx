import { Combobox } from "@base-ui/react/combobox";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { focus } from "./styles/a11y.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { floatingMotion } from "./styles/floating-motion.stylex.ts";
import { control, glyph, media, menu, radius, row, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { role, type } from "./styles/vars.stylex.ts";
import { PickerTrigger } from "./button.tsx";
import type { PickerTriggerProps } from "./button.tsx";
import { Icon } from "./icon.tsx";

const styles = create({
  clear: {
    minWidth: row.heightMd,
    minHeight: row.heightMd,
  },
  popup: {
    display: "flex",
    flexDirection: "column",
    width: "min(280px, var(--available-width))",
    minWidth: "min(280px, var(--available-width))",
    maxWidth: "min(280px, var(--available-width))",
    maxHeight: "min(320px, var(--available-height))",
    padding: 0,
    overflowY: "clip",
    borderRadius: radius.control,
    outline: "none",
    color: role.contentPrimary,
  },
  input: {
    boxSizing: "border-box",
    flexShrink: 0,
    width: "100%",
    height: control.heightXl,
    margin: 0,
    paddingBlock: 0,
    paddingInline: space.s3,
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
  list: {
    display: "flex",
    flexDirection: "column",
    flex: "0 1 auto",
    minHeight: 0,
    paddingBlock: space.s1_5,
    overflowY: "auto",
    overscrollBehavior: "contain",
    outline: "none",
  },
  item: {
    fontWeight: type.weightSemimedium,
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 12px",
    alignItems: "center",
    columnGap: space.s1_5,
    minHeight: row.heightMd,
    paddingBlock: 0,
    paddingInline: space.s3,
    borderRadius: radius.control,
    outlineStyle: { default: "none", "[data-highlighted]": { [media.forcedColors]: "solid" } },
    outlineWidth: 1,
    outlineColor: "Highlight",
    outlineOffset: -1,
    backgroundColor: { default: "transparent", "[data-highlighted]": role.fillSecondary },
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
  groupLabel: {
    paddingBlockStart: space.s1_5,
    paddingBlockEnd: space.s0_5,
    paddingInline: space.s3,
    color: role.contentSecondary,
  },
  separator: {
    flexShrink: 0,
    height: 1,
    marginBlock: space.s1,
    backgroundColor: role.strokeQuaternary,
  },
  empty: {
    flexShrink: 0,
    padding: { default: 0, ":not(:empty)": `${space.s2_5} ${space.s3}` },
    color: role.contentSecondary,
  },
});

const inputVariants = create({
  popup: {},
  inline: { height: row.heightMd, paddingInline: space.s2 },
});

const listVariants = create({
  popup: {},
  inline: {
    display: "block",
    flex: 1,
    marginInline: `calc(${space.s1} * -1)`,
    paddingBlock: 0,
    paddingInline: space.s1,
  },
});

const itemVariants = create({
  popup: {},
  inline: {
    gridTemplateColumns: `minmax(0, 1fr) ${glyph.sm}`,
    columnGap: space.s2,
    minHeight: row.heightMd,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    borderRadius: menu.itemRadius,
  },
});

const itemIndicatorVariants = create({
  popup: {},
  inline: { width: glyph.sm },
});

type AutocompleteVariant = keyof typeof inputVariants;

/**
 * Picks one value from a long list by typing to narrow it down. Holds the value, the search text
 * and the open state.
 */
export const Autocomplete = Combobox.Root;

/**
 * Groups related options. Pass the group's own `items` and render them with
 * `AutocompleteCollection`.
 */
export const AutocompleteGroup = Combobox.Group;

/** Renders the matching items of the `AutocompleteGroup` it sits in. */
export const AutocompleteCollection = Combobox.Collection;

/** An outlined button that shows the chosen value and opens the popup. */
export function AutocompleteTrigger({
  width,
  xstyle,
  className,
  style,
  ...rest
}: Omit<Combobox.Trigger.Props, "className" | "style" | "render"> &
  Pick<PickerTriggerProps, "width" | "xstyle" | "className" | "style">): ReactElement {
  return (
    <Combobox.Trigger
      data-slot="autocomplete-trigger"
      render={<PickerTrigger width={width} xstyle={xstyle} className={className} style={style} />}
      {...rest}
    />
  );
}

/** A button that clears the chosen value. Give it an icon, and an `aria-label` to name it. */
export const AutocompleteClear: (
  props: StyledProps<Combobox.Clear.Props, Restyle<"AutocompleteClear">> & {
    readonly "aria-label": string;
  },
) => ReactElement = styled(
  "AutocompleteClear",
  Combobox.Clear,
  [styles.clear, focus.ring],
  "autocomplete-clear",
);

/** Props of the autocomplete popup, with the options for where it sits against its trigger. */
export type AutocompleteContentProps = StyledProps<
  Combobox.Popup.Props,
  Restyle<"AutocompleteContent">
> &
  Pick<
    Combobox.Positioner.Props,
    "side" | "align" | "sideOffset" | "alignOffset" | "anchor" | "collisionAvoidance"
  >;

/** The popup that holds the search field and the list. */
export function AutocompleteContent({
  side = "bottom",
  align = "start",
  sideOffset = 4,
  alignOffset,
  anchor,
  collisionAvoidance,
  className,
  style,
  xstyle,
  ...rest
}: AutocompleteContentProps): ReactElement {
  return (
    <Combobox.Portal>
      <Combobox.Positioner
        positionMethod="fixed"
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        anchor={anchor}
        collisionAvoidance={collisionAvoidance}
        collisionPadding={8}
        {...props(floatingSurfaceStyles.positioner)}
      >
        <Combobox.Popup
          data-slot="autocomplete-content"
          {...mergeStyleProps(
            props(floatingSurfaceStyles.popup, styles.popup, floatingMotion.side, xstyle),
            className,
            style,
          )}
          {...rest}
        />
      </Combobox.Positioner>
    </Combobox.Portal>
  );
}

/** The search field that narrows the list as people type. */
export function AutocompleteInput({
  variant = "popup",
  className,
  style,
  xstyle,
  ...rest
}: StyledProps<Combobox.Input.Props, Restyle<"AutocompleteInput">> & {
  readonly variant?: AutocompleteVariant;
}): ReactElement {
  return (
    <Combobox.Input
      data-slot="autocomplete-input"
      {...mergeStyleProps(
        props(
          styles.input,
          variant === "popup" && hairline.blockEnd,
          inputVariants[variant],
          xstyle,
        ),
        className,
        style,
      )}
      {...rest}
    />
  );
}

/** Holds the options and scrolls when they don't fit. */
export function AutocompleteList({
  variant = "popup",
  className,
  style,
  xstyle,
  ...rest
}: StyledProps<Combobox.List.Props, Restyle<"AutocompleteList">> & {
  readonly variant?: AutocompleteVariant;
}): ReactElement {
  return (
    <Combobox.List
      data-slot="autocomplete-list"
      {...mergeStyleProps(props(styles.list, listVariants[variant], xstyle), className, style)}
      {...rest}
    />
  );
}

/** One option, with a checkmark when chosen. */
export function AutocompleteItem({
  variant = "popup",
  children,
  className,
  style,
  xstyle,
  ...rest
}: StyledProps<Combobox.Item.Props, Restyle<"AutocompleteItem">> & {
  readonly variant?: AutocompleteVariant;
}): ReactElement {
  return (
    <Combobox.Item
      data-slot="autocomplete-item"
      {...mergeStyleProps(
        props(text.base, styles.item, itemVariants[variant], xstyle),
        className,
        style,
      )}
      {...rest}
    >
      <span {...props(truncate, styles.itemText)}>{children}</span>
      <Combobox.ItemIndicator {...props(styles.itemIndicator, itemIndicatorVariants[variant])}>
        <Icon name="checkmark" size="2xs" />
      </Combobox.ItemIndicator>
    </Combobox.Item>
  );
}

/** A small heading that names an `AutocompleteGroup`. */
export const AutocompleteGroupLabel = styled(
  "AutocompleteGroupLabel",
  Combobox.GroupLabel,
  [text.sm, styles.groupLabel],
  "autocomplete-group-label",
);

/** A line between groups of options. */
export const AutocompleteSeparator = styled(
  "AutocompleteSeparator",
  Combobox.Separator,
  styles.separator,
  "autocomplete-separator",
);

/** The message shown when nothing matches the search. */
export const AutocompleteEmpty = styled(
  "AutocompleteEmpty",
  Combobox.Empty,
  [text.sm, styles.empty],
  "autocomplete-empty",
);

/**
 * A message about the list, such as a loading notice, announced to screen readers when it changes.
 */
export const AutocompleteStatus = styled(
  "AutocompleteStatus",
  Combobox.Status,
  [text.sm, styles.empty],
  "autocomplete-status",
);
