import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import type { BadgeOptions } from "./badge.types.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { radius, space } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { role, type } from "./styles/vars.stylex.ts";
import { intent, surfaceTheme } from "./surface-theme.ts";

const TONES = {
  neutral: null,
  info: surfaceTheme.blue,
  success: intent.success,
  warning: intent.warning,
  danger: intent.danger,
} as const satisfies Record<NonNullable<BadgeOptions["tone"]>, unknown>;

const styles = create({
  root: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    height: space.s5,
    paddingInline: space.s1_5,
    borderRadius: radius.indicator,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    verticalAlign: "middle",
  },
  dot: {
    width: space.s1_5,
    height: space.s1_5,
    flexShrink: 0,
    borderRadius: radius.pill,
    backgroundColor: role.contentAccent,
  },
  neutralDot: { backgroundColor: role.contentTertiary },
});

/** The props of {@linkcode Badge}: a `span`'s props, its tone and whether it shows a dot. */
export type BadgeProps = StyledProps<ComponentProps<"span">, Restyle<"Badge">> & BadgeOptions;

/** A short status or count in a small tinted label, such as "Passing" or "3 new". */
export function Badge({
  tone = "neutral",
  dot = false,
  children,
  className,
  style,
  xstyle,
  ...rest
}: BadgeProps): ReactElement {
  return (
    <span
      {...rest}
      {...mergeStyleProps(props(TONES[tone], text.sm, styles.root, xstyle), className, style)}
    >
      {dot ? <span {...props(styles.dot, tone === "neutral" && styles.neutralDot)} /> : null}
      {children}
    </span>
  );
}
