import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import type { TextOptions } from "./text.types.ts";
import { role, text, tint } from "./tokens.native.ts";

const leading = (step: keyof typeof text) => ({ ...text[step], lineHeight: `${text[step].lineHeight}px` });

const sizes = css.create({
  xs: leading("xs"),
  sm: leading("sm"),
  base: leading("base"),
  lg: leading("lg"),
  xl: leading("xl"),
  "2xl": leading("2xl"),
  "3xl": leading("3xl"),
});

const tones = css.create({
  primary: { color: role.contentPrimary },
  secondary: { color: role.contentSecondary },
  tertiary: { color: role.contentTertiary },
  info: { color: tint.blueContentAccent },
  success: { color: tint.greenContentAccent },
  warning: { color: tint.yellowContentAccent },
  danger: { color: tint.redContentAccent },
});

const styles = css.create({
  regular: { fontWeight: 400 },
  medium: { fontWeight: 500 },
  semibold: { fontWeight: 600 },
  tabular: { fontVariant: "tabular-nums" },
});

/** The props of {@linkcode Text}: an `html.span`'s props and its look. */
export type TextProps = ComponentProps<typeof html.span> & TextOptions;

/** Body text in one of the type scale's sizes and a tone, such as a caption or a status line. */
export function Text({
  size = "base",
  tone = "primary",
  weight = "regular",
  tabular = false,
  style,
  ...rest
}: TextProps): ReactElement {
  return (
    <html.span
      {...rest}
      style={[sizes[size], tones[tone], styles[weight], tabular && styles.tabular, style]}
    />
  );
}
