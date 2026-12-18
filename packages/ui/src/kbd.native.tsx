import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import type { KbdOptions } from "./kbd.types.ts";
import { glyph, hairline, radius, role, space, text } from "./tokens.native.ts";

export type { KbdSize, KbdVariant } from "./kbd.types.ts";

const leading = (step: "xs" | "sm") => ({
  fontSize: text[step].fontSize,
  lineHeight: `${text[step].lineHeight}px`,
});

const ring = {
  borderWidth: hairline,
  borderStyle: "solid",
  borderColor: role.strokeQuaternary,
} as const;

const styles = css.create({
  kbd: {
    ...leading("sm"),
    display: "flex",
    flexDirection: "row",
    alignSelf: "flex-start",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s0_5,
    flexShrink: 0,
    paddingBlock: space.px,
    paddingInline: space.s1,
    borderRadius: radius.indicator,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontWeight: 500,
    fontVariant: "tabular-nums",
  },
  md: { paddingBlock: space.s0_5, paddingInline: space.s1_5 },
  ring,
  bare: { padding: 0, backgroundColor: "transparent" },
  small: leading("xs"),
  cap: {
    ...ring,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: glyph.md,
    height: glyph.md,
    borderRadius: radius.indicator,
    backgroundColor: role.fillTertiary,
  },
  capMd: { minWidth: glyph.lg, height: glyph.lg },
  wideCap: { paddingInline: space.s1_5 },
  held: { backgroundColor: role.fillPrimary, color: role.contentPrimary },
  invertedText: { color: role.contentOnInteractiveStrong },
  invertedSurface: {
    backgroundColor: "transparent",
    borderColor: role.contentOnInteractiveStrong,
    color: role.contentOnInteractiveStrong,
  },
  disabled: { color: role.contentDisabled, opacity: 0.75 },
});

/** The keys a {@linkcode Kbd} shows and how it draws them, with an `html.div`'s props. */
export type KbdProps = Omit<ComponentProps<typeof html.div>, "children"> & KbdOptions;

/** A keyboard shortcut, drawn as a pill, a row of key caps or plain text. */
export function Kbd({
  keys,
  size = "sm",
  variant = "pill",
  held = false,
  inverted = false,
  disabled = false,
  style,
  ...rest
}: KbdProps): ReactElement {
  const pill = variant === "pill";
  const keycap = variant === "keycap";

  return (
    <html.div
      {...rest}
      style={[
        styles.kbd,
        pill && size === "md" && styles.md,
        pill && styles.ring,
        pill && inverted && styles.invertedSurface,
        !pill && styles.bare,
        keycap && size === "sm" && styles.small,
        !pill && inverted && styles.invertedText,
        held && !keycap && styles.held,
        disabled && styles.disabled,
        style,
      ]}
    >
      {keys.map((key, index) =>
        keycap ? (
          <html.div
            // oxlint-disable-next-line react/no-array-index-key -- a shortcut's keys are fixed, and the same key can come twice
            key={`${key}-${index}`}
            style={[
              styles.cap,
              size === "md" && styles.capMd,
              inverted && styles.invertedSurface,
              key.length > 1 && styles.wideCap,
              held && styles.held,
            ]}
          >
            <html.span>{key}</html.span>
          </html.div>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- a shortcut's keys are fixed, and the same key can come twice
          <html.span key={`${key}-${index}`}>{key}</html.span>
        ),
      )}
    </html.div>
  );
}
