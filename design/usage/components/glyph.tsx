// An NDS icon in one of the content steps, since an instance of a code component takes no fill.
import * as built from "../../nds/kit/out/primitives.js";
import type { IconName } from "../../nds/kit/primitives.tsx";

const INK = {
  primary: "var(--nyte-content-primary)",
  secondary: "var(--nyte-content-secondary)",
  tertiary: "var(--nyte-content-tertiary)",
  warning: "light-dark(#955a14, #f79000)",
  danger: "light-dark(#a63536, #ff535a)",
} as const;

type GlyphProps = {
  name?: IconName;
  size?: "xs" | "sm" | "md";
  tone?: keyof typeof INK;
};

/** A Central Icon from NDS, tinted. */
export function Glyph({ name = "refresh", size = "sm", tone = "secondary" }: GlyphProps) {
  return (
    <span style={{ display: "inline-flex", color: INK[tone] }}>
      <built.Icon name={name} size={size} />
    </span>
  );
}
