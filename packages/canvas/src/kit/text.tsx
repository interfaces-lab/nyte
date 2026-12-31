import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { text, truncate as truncateText } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";

const heading = create({
  base: {
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightSemibold,
    textWrap: "balance",
  },
});

const headingSizes = { 1: text.xl, 2: text.lg, 3: text.base } as const;

export function Heading({
  level = 2,
  children,
}: {
  readonly level?: 1 | 2 | 3;
  readonly children?: ReactNode;
}): ReactElement {
  const styled = props(headingSizes[level], heading.base);

  if (level === 1) return <h1 {...styled}>{children}</h1>;

  if (level === 3) return <h3 {...styled}>{children}</h3>;

  return <h2 {...styled}>{children}</h2>;
}

const styles = create({
  base: { margin: 0, minWidth: 0, color: role.contentPrimary },
  secondary: { color: role.contentSecondary },
  tertiary: { color: role.contentTertiary },
  medium: { fontWeight: type.weightMedium },
  semibold: { fontWeight: type.weightSemibold },
  mono: { fontVariantLigatures: "none" },
  alignStart: { textAlign: "start" },
  alignCenter: { textAlign: "center" },
  alignEnd: { textAlign: "end" },
});

const textAligns = {
  start: styles.alignStart,
  center: styles.alignCenter,
  end: styles.alignEnd,
} as const;

export function Text({
  size = "base",
  tone = "primary",
  weight = "normal",
  mono = false,
  truncate = false,
  align,
  children,
}: {
  readonly size?: "xs" | "sm" | "base" | "lg";
  readonly tone?: "primary" | "secondary" | "tertiary";
  readonly weight?: "normal" | "medium" | "semibold";
  readonly mono?: boolean;
  readonly truncate?: boolean;
  readonly align?: keyof typeof textAligns;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <p
      {...props(
        mono ? text.code : text[size],
        styles.base,
        tone !== "primary" && styles[tone],
        weight !== "normal" && styles[weight],
        mono && styles.mono,
        truncate && truncateText,
        align !== undefined && textAligns[align],
      )}
    >
      {children}
    </p>
  );
}
