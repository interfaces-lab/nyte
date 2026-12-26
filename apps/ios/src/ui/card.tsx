import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { radii, space, tokens } from "./theme.ts";

export function Card({
  children,
  inset = "screen",
  tone = "card",
}: {
  children: ReactNode;
  inset?: "screen" | "none";
  tone?: "card" | "block";
}) {
  return (
    <html.div style={[styles.card, tones[tone], inset === "screen" && styles.inset]}>
      {children}
    </html.div>
  );
}

const styles = css.create({
  card: {
    borderRadius: radii.groupedCard,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  inset: { marginInline: space.gutter },
});

const tones = css.create({
  card: { backgroundColor: tokens.groupedCard },
  block: { backgroundColor: tokens.opaqueCard },
});
