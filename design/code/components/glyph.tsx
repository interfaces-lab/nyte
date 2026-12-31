// An NDS icon in a content step or an intent, since an instance of a code component takes no fill.
import * as built from "../../nds/kit/out/primitives.js";
import type { IconName } from "../../nds/kit/primitives.tsx";

const INK = {
  primary: "var(--nyte-content-primary)",
  secondary: "var(--nyte-content-secondary)",
  tertiary: "var(--nyte-content-tertiary)",
  warning: "light-dark(oklch(52.318% 0.11016 64.046), oklch(74.673% 0.17108 62.497))",
  danger: "light-dark(oklch(49.587% 0.14862 23.872), oklch(68.091% 0.20772 22.387))",
} as const;

type GlyphProps = {
  name?: IconName;
  size?: "xs" | "sm" | "md";
  tone?: keyof typeof INK;
};

/** A Central Icon from NDS, tinted. */
export function Glyph({ name = "triangle-alert", size = "xs", tone = "secondary" }: GlyphProps) {
  return (
    <span style={{ display: "inline-flex", color: INK[tone] }}>
      <built.Icon name={name} size={size} />
    </span>
  );
}
