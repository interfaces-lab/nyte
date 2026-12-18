import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { create, defaultMarker, props, when } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { srOnly } from "./styles/a11y.stylex.ts";
import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import {
  command,
  control,
  glyph,
  layer,
  media,
  radius,
  row,
  space,
  target,
} from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { motion, role, type } from "./styles/vars.stylex.ts";
import { Icon } from "./icon.tsx";
import { Kbd } from "./kbd.tsx";

const styles = create({
  backdrop: {
    position: "fixed",
    inset: 0,
    zIndex: layer.commandBackdrop,
    backgroundColor: role.bgScrim,
    pointerEvents: { default: null, "[data-closed]": "none" },
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationNormal,
      "[data-ending-style]": motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  viewport: {
    position: "fixed",
    inset: 0,
    zIndex: layer.command,
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingBlockStart: "clamp(48px, 20vh, 200px)",
    paddingBlockEnd: space.s4,
    paddingInline: space.s4,
    overflow: "clip",
  },
  popup: {
    display: "flex",
    flexDirection: "column",
    width: "min(720px, 100%)",
    maxHeight: "min(544px, 100%)",
    position: "relative",
    borderRadius: radius.surface,
    outlineStyle: { default: "none", [media.forcedColors]: "solid" },
    outlineWidth: 1,
    outlineColor: "CanvasText",
    overflow: "clip",
    color: role.contentPrimary,
    pointerEvents: { default: null, "[data-closed]": "none" },
    opacity: { default: 1, "[data-starting-style]": 0, "[data-ending-style]": 0 },
    transform: {
      default: "none",
      "[data-starting-style]": "translate3d(0, -4px, 0) scale(0.98)",
      "[data-ending-style]": "translate3d(0, -4px, 0) scale(0.98)",
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    transitionProperty: "opacity, transform",
    transitionDuration: {
      default: motion.durationNormal,
      "[data-ending-style]": motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  inputGroup: {
    display: "grid",
    gridTemplateColumns: `${glyph.md} minmax(0, 1fr) auto`,
    alignItems: "center",
    gap: space.s2,
    flexShrink: 0,
    minHeight: `max(${command.barHeight}, calc(${target.min} + ${space.s4}))`,
    paddingInline: `calc(${space.s1} + ${space.s2_5})`,
    outlineStyle: { default: "none", ":focus-within": { [media.forcedColors]: "solid" } },
    outlineWidth: 1,
    outlineColor: "Highlight",
    outlineOffset: -1,
    color: role.contentSecondary,
    cursor: "text",
  },
  inputIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    boxSizing: "border-box",
    width: "100%",
    height: row.heightLg,
    margin: 0,
    padding: 0,
    borderStyle: "none",
    outline: "none",
    backgroundColor: "transparent",
    color: role.contentPrimary,
    fontFamily: type.fontSans,
    fontWeight: type.weightRegular,
    fontSize: {
      default: type.fontBase,
      "@media (pointer: coarse)": `max(16px, ${type.fontBase})`,
    },
    lineHeight: type.leadingBase,
    "::placeholder": { color: role.contentTertiary },
  },
  list: {
    minHeight: 0,
    flex: "1 1 auto",
    paddingInline: space.s2,
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollPaddingBlock: 8,
    outline: "none",
  },
  group: {
    display: "grid",
    rowGap: space.s0_5,
    paddingBlockEnd: space.s2,
  },
  groupLabel: {
    paddingInline: space.s2,
    paddingBlockStart: space.s2,
    paddingBlockEnd: space.s1_5,
    color: role.contentTertiary,
    fontWeight: type.weightMedium,
    userSelect: "none",
  },
  item: {
    fontWeight: type.weightRegular,
    boxSizing: "border-box",
    display: "grid",
    gridTemplateColumns: `${glyph.md} minmax(0, 1fr) auto`,
    alignItems: "center",
    columnGap: space.s2,
    minHeight: command.rowHeight,
    paddingBlock: space.s1_5,
    paddingInlineStart: space.s2,
    paddingInlineEnd: space.s2_5,
    borderRadius: row.radius,
    outlineStyle: { default: "none", "[data-highlighted]": { [media.forcedColors]: "solid" } },
    outlineWidth: 1,
    outlineColor: "Highlight",
    outlineOffset: -1,
    backgroundColor: { default: "transparent", "[data-highlighted]": role.fillSecondary },
    color: { default: role.contentPrimary, "[data-disabled]": role.contentDisabled },
    scrollMarginBlock: 8,
    cursor: "default",
    userSelect: "none",
  },
  itemBare: { gridTemplateColumns: "minmax(0, 1fr) auto" },
  itemLeading: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: glyph.md,
    height: glyph.md,
    color: {
      default: role.contentSecondary,
      [when.ancestor("[data-highlighted]")]: role.contentPrimary,
    },
  },
  itemLabel: { minWidth: 0 },
  itemMeta: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
  separator: {
    flexShrink: 0,
    height: 1,
    marginBlock: space.s1,
    marginInline: space.s3,
    backgroundColor: role.strokeQuaternary,
  },
  empty: {
    display: "grid",
    placeItems: "center",
    minHeight: { default: 0, ":not(:empty)": `calc(${space.s8} * 2)` },
    paddingInline: { default: 0, ":not(:empty)": space.s4 },
    color: role.contentSecondary,
    fontWeight: type.weightSemimedium,
    textAlign: "center",
  },
  footer: {
    display: "flex",
    alignItems: "center",
    gap: space.s4,
    flexShrink: 0,
    paddingBlock: space.s1_5,
    paddingInlineStart: space.s4,
    paddingInlineEnd: space.s2,
    color: role.contentSecondary,
    userSelect: "none",
  },
  hint: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s2,
    whiteSpace: "nowrap",
  },
  mark: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: control.heightMd,
    height: control.heightMd,
    marginInlineStart: "auto",
    color: role.contentQuaternary,
  },
});

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

const DITHER_CELLS = 9;

const DITHER_PIXEL = 2;

function ditherPaths(): { readonly lit: string; readonly unlit: string } {
  const lit: string[] = [];
  const unlit: string[] = [];
  const middle = DITHER_CELLS / 2;

  for (let y = 0; y < DITHER_CELLS; y += 1) {
    for (let x = 0; x < DITHER_CELLS; x += 1) {
      const nx = (x + 0.5 - middle) / middle;
      const ny = (y + 0.5 - middle) / middle;
      const depth = 1 - nx * nx - ny * ny;
      const threshold = BAYER4[(y % 4) * 4 + (x % 4)];

      if (depth <= 0 || threshold === undefined) continue;

      const square = `M${String(x * DITHER_PIXEL)} ${String(y * DITHER_PIXEL)}h${String(
        DITHER_PIXEL - 1,
      )}v${String(DITHER_PIXEL - 1)}h-${String(DITHER_PIXEL - 1)}z`;
      const shade = -0.62 * nx - 0.5 * ny + 0.6 * Math.sqrt(depth);

      (shade * 16 > threshold + 0.5 ? lit : unlit).push(square);
    }
  }

  return { lit: lit.join(""), unlit: unlit.join("") };
}

const DITHER = ditherPaths();

type PaletteProps<ItemValue> = Pick<
  Autocomplete.Root.Props<ItemValue>,
  | "value"
  | "defaultValue"
  | "onValueChange"
  | "onItemHighlighted"
  | "itemToStringValue"
  | "loopFocus"
> & {
  readonly items: readonly ItemValue[];
};

function CommandPopup<ItemValue>({
  title = "Command palette",
  items,
  loopFocus,
  value,
  defaultValue,
  onValueChange,
  onItemHighlighted,
  itemToStringValue,
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Dialog.Popup.Props, Restyle<"Command.Popup">> &
  PaletteProps<ItemValue> & {
    readonly title?: string;
  }): ReactElement {
  return (
    <Dialog.Portal>
      <Dialog.Backdrop data-slot="command-backdrop" {...props(styles.backdrop)} />
      <Dialog.Viewport {...props(styles.viewport)}>
        <Dialog.Popup
          data-slot="command-popup"
          {...rest}
          {...mergeStyleProps(
            props(
              floatingSurfaceStyles.material,
              floatingSurfaceStyles.modalPopup,
              hairline.floatingRing,
              styles.popup,
              xstyle,
            ),
            className,
            style,
          )}
        >
          <Dialog.Title {...props(srOnly)}>{title}</Dialog.Title>
          <Autocomplete.Root
            open
            inline
            mode="none"
            autoHighlight="always"
            keepHighlight
            loopFocus={loopFocus}
            items={items}
            value={value}
            defaultValue={defaultValue}
            onValueChange={onValueChange}
            onItemHighlighted={onItemHighlighted}
            itemToStringValue={itemToStringValue}
          >
            {children}
          </Autocomplete.Root>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  );
}

function CommandInput({
  trailing,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Autocomplete.Input.Props, Restyle<"Command.Input">> & {
  readonly trailing?: ReactNode;
}): ReactElement {
  return (
    <Autocomplete.InputGroup data-slot="command-input-group" {...props(styles.inputGroup)}>
      <span aria-hidden="true" {...props(styles.inputIcon)}>
        <Icon name="search" size="md" />
      </span>
      <Autocomplete.Input
        data-slot="command-input"
        autoComplete="off"
        spellCheck={false}
        autoFocus
        {...rest}
        {...mergeStyleProps(props(styles.input, xstyle), className, style)}
      />
      {trailing}
    </Autocomplete.InputGroup>
  );
}

function CommandGroup({
  heading,
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Autocomplete.Group.Props> & {
  readonly heading?: ReactNode;
}): ReactElement {
  return (
    <Autocomplete.Group
      data-slot="command-group"
      {...rest}
      {...mergeStyleProps(props(styles.group, xstyle), className, style)}
    >
      {heading !== undefined && (
        <Autocomplete.GroupLabel {...props(text.sm, styles.groupLabel)}>
          {heading}
        </Autocomplete.GroupLabel>
      )}
      {children}
    </Autocomplete.Group>
  );
}

function CommandItem({
  value,
  leading,
  meta,
  shortcut,
  children,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Omit<Autocomplete.Item.Props, "value">, Restyle<"Command.Item">> & {
  readonly value: unknown;
  readonly leading?: ReactNode;
  readonly meta?: ReactNode;
  readonly shortcut?: readonly string[];
}): ReactElement {
  const shortcutShown = shortcut !== undefined && shortcut.length > 0;

  return (
    <Autocomplete.Item
      data-slot="command-item"
      value={value}
      {...rest}
      {...mergeStyleProps(
        props(
          text.base,
          styles.item,
          leading === undefined && styles.itemBare,
          defaultMarker(),
          xstyle,
        ),
        className,
        style,
      )}
    >
      {leading !== undefined && (
        <span aria-hidden="true" {...props(styles.itemLeading)}>
          {leading}
        </span>
      )}
      <span {...props(truncate, styles.itemLabel)}>{children}</span>
      {(meta !== undefined || shortcutShown) && (
        <span {...props(text.base, styles.itemMeta)}>
          {meta}
          {shortcutShown && <Kbd keys={shortcut} variant="keycap" />}
        </span>
      )}
    </Autocomplete.Item>
  );
}

function CommandHint({
  keys,
  children,
}: {
  readonly keys: readonly string[];
  readonly children: string;
}): ReactElement {
  return (
    <span {...props(styles.hint)}>
      <Kbd keys={keys} variant="keycap" />
      {children}
    </span>
  );
}

function CommandFooter({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<ComponentProps<"footer">, Restyle<"Command.Footer">>): ReactElement {
  return (
    <footer
      aria-hidden="true"
      data-slot="command-footer"
      {...rest}
      {...mergeStyleProps(
        props(text.sm, styles.footer, hairline.blockStart, xstyle),
        className,
        style,
      )}
    >
      <CommandHint keys={["↑", "↓"]}>Navigate</CommandHint>
      <CommandHint keys={["↵"]}>Select</CommandHint>
      <CommandHint keys={["esc"]}>Close</CommandHint>
      <span {...props(styles.mark)}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" shapeRendering="crispEdges">
          <path d={DITHER.unlit} fill="currentColor" opacity={0.1} />
          <path d={DITHER.lit} fill="currentColor" />
        </svg>
      </span>
    </footer>
  );
}

/**
 * A search palette that opens over the app behind a dimmed backdrop, for finding and running
 * commands, files and other things.
 */
const commandParts = {
  /** Holds the palette's open state. */
  Root: Dialog.Root,
  /** Opens the palette. Pass a `Button` through `render`. */
  Trigger: styled("Command.Trigger", Dialog.Trigger),
  /**
   * The palette itself. Takes the matching `items` and the search text, and doesn't filter on its
   * own.
   */
  Popup: CommandPopup,
  /** The search field at the top of the palette. It takes focus when the palette opens. */
  Input: CommandInput,
  /** Holds the palette's groups and items, and scrolls when they don't fit. */
  List: styled("Command.List", Autocomplete.List, styles.list, "command-list"),
  /** Groups related items under an optional `heading`. */
  Group: CommandGroup,
  /** A line between groups. */
  Separator: styled(
    "Command.Separator",
    Autocomplete.Separator,
    styles.separator,
    "command-separator",
  ),
  /** One result. Run its action from `onClick`. */
  Item: CommandItem,
  /** The message shown when there are no results. */
  Empty: styled("Command.Empty", Autocomplete.Empty, [text.base, styles.empty], "command-empty"),
  /** A strip under the list with key hints for navigating, choosing and closing. */
  Footer: CommandFooter,
  /** Closes the palette. Pass a `Button` through `render`. */
  Close: styled("Command.Close", Dialog.Close),
};

export { commandParts as Command };
