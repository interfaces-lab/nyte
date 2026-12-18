import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { Icon } from "./icon.tsx";
import type { IconName } from "./icon-names.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { glyph, media, radius, space } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { motion, role, strokeWidth, type } from "./styles/vars.stylex.ts";

const styles = create({
  kbd: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s0_5,
    flexShrink: 0,
    paddingBlock: space.px,
    paddingInline: space.s1,
    borderRadius: radius.indicator,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontFamily: type.fontSans,
    fontWeight: type.weightMedium,
    fontFeatureSettings: '"ss02"',
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    userSelect: "none",
    transitionProperty: "background-color, color",
    transitionDuration: {
      default: motion.durationInstant,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  md: {
    paddingBlock: space.s0_5,
    paddingInline: space.s1_5,
  },
  plain: { padding: 0, backgroundColor: "transparent" },
  keycaps: { padding: 0, backgroundColor: "transparent" },
  cap: {
    boxSizing: "border-box",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: glyph.md,
    height: glyph.md,
    borderRadius: radius.indicator,
    backgroundColor: role.fillTertiary,
  },
  capMd: {
    minWidth: glyph.lg,
    height: glyph.lg,
  },
  wideCap: { paddingInline: space.s1_5 },
  held: { backgroundColor: role.fillPrimary, color: role.contentPrimary },
  invertedText: { color: role.contentOnInteractiveStrong },
  invertedSurface: {
    backgroundColor: `color-mix(in oklab, ${role.contentOnInteractiveStrong} 16%, transparent)`,
    color: role.contentOnInteractiveStrong,
    boxShadow: `inset 0 0 0 ${strokeWidth.hairline} color-mix(in oklab, ${role.contentOnInteractiveStrong} 24%, transparent)`,
    outlineStyle: { default: null, [media.forcedColors]: "solid" },
    outlineWidth: { default: null, [media.forcedColors]: 1 },
    outlineColor: { default: null, [media.forcedColors]: "CanvasText" },
    outlineOffset: { default: null, [media.forcedColors]: -1 },
  },
  label: { width: "calc-size(max-content, round(up, size, 1px))" },
  disabled: {
    color: role.contentDisabled,
    opacity: 0.75,
  },
});

const KEY_GLYPHS: Readonly<Partial<Record<string, IconName>>> = {
  "⌘": "command",
  "↑": "arrow-up",
  "↓": "arrow-down",
  "↵": "return",
};

/** How large a {@linkcode Kbd}'s keys are. */
export type KbdSize = "sm" | "md";

/** How a {@linkcode Kbd} draws its keys: one pill around them all, a cap per key, or bare text. */
export type KbdVariant = "pill" | "keycap" | "plain";

/** The keys a {@linkcode Kbd} shows and how it draws them. */
export type KbdProps = Omit<StyledProps<ComponentProps<"kbd">, Restyle<"Kbd">>, "children"> & {
  readonly keys: readonly string[];
  readonly size?: KbdSize;
  readonly variant?: KbdVariant;
  readonly held?: boolean;
  readonly inverted?: boolean;
  readonly disabled?: boolean;
};

function KeyLabel({ name, size }: { readonly name: string; readonly size: KbdSize }): ReactElement {
  const glyphName = KEY_GLYPHS[name];
  if (glyphName === undefined) return <span {...props(styles.label)}>{name}</span>;
  return <Icon name={glyphName} size={size === "md" ? "sm" : "xs"} label={name} />;
}

/** A keyboard shortcut, drawn as a pill, a row of key caps or plain text. */
export function Kbd({
  keys,
  size = "sm",
  variant = "pill",
  held = false,
  inverted = false,
  disabled = false,
  className,
  style,
  xstyle,
  ...rest
}: KbdProps): ReactElement {
  const plain = variant === "plain";
  const keycap = variant === "keycap";

  return (
    <kbd
      data-slot="kbd"
      data-disabled={disabled ? "" : undefined}
      {...rest}
      {...mergeStyleProps(
        props(
          text.sm,
          styles.kbd,
          !plain && !keycap && size === "md" && styles.md,
          !plain && !keycap && !inverted && hairline.ring,
          plain && styles.plain,
          keycap && [size === "md" ? text.sm : text.xs, styles.keycaps],
          inverted && (plain || keycap ? styles.invertedText : styles.invertedSurface),
          held && !keycap && styles.held,
          disabled && styles.disabled,
          xstyle,
        ),
        className,
        style,
      )}
    >
      {keys.map((key, index) =>
        keycap ? (
          <span
            // oxlint-disable-next-line react/no-array-index-key -- a shortcut's keys are fixed, and the same key can come twice
            key={`${key}-${index}`}
            {...props(
              styles.cap,
              size === "md" && styles.capMd,
              !inverted && hairline.ring,
              inverted && styles.invertedSurface,
              key.length > 1 && styles.wideCap,
              held && styles.held,
            )}
          >
            <KeyLabel name={key} size={size} />
          </span>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- a shortcut's keys are fixed, and the same key can come twice
          <KeyLabel key={`${key}-${index}`} name={key} size={size} />
        ),
      )}
    </kbd>
  );
}
