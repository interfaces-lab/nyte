import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { glyphs, layout, space, textStyles, textTones, useTheme } from "./theme.ts";

const STACK_GAP = 6;

const BODY_WIDTH = 280;

export function EmptyState({
  title,
  description,
  systemImage,
  children,
}: {
  title: string;
  description?: string;
  systemImage?: SFSymbol;
  children?: ReactNode;
}) {
  const theme = useTheme();

  return (
    <html.div style={styles.content}>
      {systemImage ? (
        <SymbolView
          name={systemImage}
          type="hierarchical"
          size={glyphs.empty}
          tintColor={theme.secondaryLabel}
        />
      ) : null}
      <html.h2 style={[textStyles.title, styles.centered, styles.title]}>{title}</html.h2>
      {description ? (
        <html.p style={[textStyles.content, textTones.secondary, styles.centered, styles.body]}>
          {description}
        </html.p>
      ) : null}
      {children === undefined ? null : <html.div style={styles.actions}>{children}</html.div>}
    </html.div>
  );
}

const styles = css.create({
  content: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: STACK_GAP,
    paddingBlock: space.empty,
    paddingInline: space.turn,
  },
  title: { margin: 0, paddingTop: STACK_GAP },
  centered: { textAlign: "center" },
  body: { margin: 0, maxWidth: BODY_WIDTH },
  actions: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: layout.controlGap,
    paddingTop: layout.slotGap,
  },
});
