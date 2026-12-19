import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { Button } from "./button.tsx";
import { Icon } from "./icon.tsx";
import type { IconName } from "./icon.tsx";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { space } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { role } from "./styles/vars.stylex.ts";
import { intent, surfaceTheme } from "./surface-theme.ts";

const TONES = {
  neutral: null,
  info: surfaceTheme.blue,
  success: intent.success,
  warning: intent.warning,
  danger: intent.danger,
} as const;

const styles = create({
  root: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    flexShrink: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    color: role.contentSecondary,
  },
  icon: { color: role.contentAccent },
  message: { flex: 1, minWidth: 0, textWrap: "pretty", overflowWrap: "anywhere" },
});

/** The props of {@linkcode Banner}: a `div`'s props, its message, tone, icon, action and dismiss. */
export type BannerProps = StyledProps<ComponentProps<"div">, Restyle<"Banner">> & {
  /** The colour, chosen by what the message means. A `danger` banner is announced at once. */
  readonly tone?: keyof typeof TONES;
  /** An icon before the message, in the tone's colour. */
  readonly icon?: IconName;
  /** One control after the message, usually a small outline `Button`. */
  readonly action?: ReactNode;
  /** Shows a close button at the end, and runs when it's pressed. */
  readonly onDismiss?: () => void;
  /** The accessible name of the close button. Defaults to "Dismiss". */
  readonly dismissLabel?: string;
};

/**
 * A message across the top of a pane or view about the whole of it, such as a terminal whose
 * shell exited. It can offer one action and a button to dismiss it.
 */
export function Banner({
  tone = "neutral",
  icon,
  action,
  onDismiss,
  dismissLabel = "Dismiss",
  children,
  className,
  style,
  xstyle,
  ...rest
}: BannerProps): ReactElement {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      {...rest}
      {...mergeStyleProps(
        props(TONES[tone], text.sm, styles.root, hairline.blockEnd, xstyle),
        className,
        style,
      )}
    >
      {icon !== undefined && (
        <Icon name={icon} size="sm" xstyle={tone !== "neutral" && styles.icon} />
      )}
      <span {...props(styles.message)}>{children}</span>
      {action}
      {onDismiss !== undefined && (
        <Button size="sm" iconOnly icon="close" aria-label={dismissLabel} onClick={onDismiss} />
      )}
    </div>
  );
}
