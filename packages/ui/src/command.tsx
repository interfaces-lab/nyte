import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { create, defaultMarker, props, when } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { DefaultControlSize } from "./control-size.tsx";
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
import { NYTE_MARK_PATH, NYTE_MARK_VIEWBOX } from "./nyte-mark.ts";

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
    gridTemplateColumns: "minmax(0, 1fr)",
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
    display: "flex",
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
  itemLeading: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: glyph.md,
    height: glyph.md,
    color: {
      default: role.contentSecondary,
      [when.ancestor("[data-highlighted]")]: role.contentPrimary,
    },
  },
  itemLabel: { flexGrow: 1, minWidth: 0 },
  itemMeta: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
    minWidth: 0,
    flexShrink: 0,
    maxWidth: "70%",
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
  itemMetaCut: { flexShrink: 1000, maxWidth: "none" },
  itemMetaText: { minWidth: 0 },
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
    fontWeight: type.weightMedium,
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
      <DefaultControlSize>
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
      </DefaultControlSize>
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
  cut = "label",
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
  readonly cut?: "label" | "meta";
  readonly shortcut?: readonly string[];
}): ReactElement {
  const shortcutShown = shortcut !== undefined && shortcut.length > 0;

  return (
    <Autocomplete.Item
      data-slot="command-item"
      value={value}
      {...rest}
      {...mergeStyleProps(props(text.base, styles.item, defaultMarker(), xstyle), className, style)}
    >
      {leading !== undefined && (
        <span aria-hidden="true" {...props(styles.itemLeading)}>
          {leading}
        </span>
      )}
      <span {...props(truncate, styles.itemLabel)}>{children}</span>
      {(meta !== undefined || shortcutShown) && (
        <span {...props(text.base, styles.itemMeta, cut === "meta" && styles.itemMetaCut)}>
          {meta !== undefined && <span {...props(truncate, styles.itemMetaText)}>{meta}</span>}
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
        <svg width="18" height="18" viewBox={NYTE_MARK_VIEWBOX} fill="currentColor">
          <path d={NYTE_MARK_PATH} />
        </svg>
      </span>
    </footer>
  );
}

const commandParts = {
  Root: Dialog.Root,
  Trigger: styled("Command.Trigger", Dialog.Trigger),
  /** Takes the matching `items` and the search text, and doesn't filter on its own. */
  Popup: CommandPopup,
  Input: CommandInput,
  List: styled("Command.List", Autocomplete.List, styles.list, "command-list"),
  Group: CommandGroup,
  Separator: styled(
    "Command.Separator",
    Autocomplete.Separator,
    styles.separator,
    "command-separator",
  ),
  Item: CommandItem,
  Empty: styled("Command.Empty", Autocomplete.Empty, [text.base, styles.empty], "command-empty"),
  Footer: CommandFooter,
  Close: styled("Command.Close", Dialog.Close),
};

export { commandParts as Command };
