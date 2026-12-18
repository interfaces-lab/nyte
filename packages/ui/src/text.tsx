import { useRender } from "@base-ui/react/use-render";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text } from "./styles/text.stylex.ts";
import { role, type } from "./styles/vars.stylex.ts";
import { intent, surfaceTheme } from "./surface-theme.ts";
import type { TextOptions } from "./text.types.ts";

const styles = create({
  primary: { color: role.contentPrimary },
  secondary: { color: role.contentSecondary },
  tertiary: { color: role.contentTertiary },
  accent: { color: role.contentAccent },
  regular: { fontWeight: type.weightRegular },
  medium: { fontWeight: type.weightMedium },
  semibold: { fontWeight: type.weightSemibold },
  tabular: { fontVariantNumeric: "tabular-nums" },
});

const TONES = {
  primary: styles.primary,
  secondary: styles.secondary,
  tertiary: styles.tertiary,
  info: [surfaceTheme.blue, styles.accent],
  success: [intent.success, styles.accent],
  warning: [intent.warning, styles.accent],
  danger: [intent.danger, styles.accent],
} as const;

/** The props of {@linkcode Text}: a `span`'s props, `render` for another element, and its look. */
export type TextProps = StyledProps<useRender.ComponentProps<"span">, Restyle<"Text">> &
  TextOptions;

/** Body text in one of the type scale's sizes and a tone, such as a caption or a status line. */
export function Text({
  size = "base",
  tone = "primary",
  weight = "regular",
  tabular = false,
  render,
  className,
  style,
  xstyle,
  ...rest
}: TextProps): ReactElement {
  return useRender({
    defaultTagName: "span",
    render,
    props: {
      ...rest,
      ...mergeStyleProps(
        props(text[size], TONES[tone], styles[weight], tabular && styles.tabular, xstyle),
        className,
        style,
      ),
    },
  });
}
